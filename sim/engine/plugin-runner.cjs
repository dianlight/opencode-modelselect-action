'use strict';

/**
 * Child process for the plugin adapter: boots the real plugin module against
 * a fake OpenCode v2 host, replays the scenario's hook steps, prints one
 * SIMRESULT JSON line. Isolated per scenario (fresh module state, sandboxed
 * HOME, no real auth).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { seedCache, isolateAuth } = require('../../plugin/test/helpers');
const v2 = require('../../plugin/src/v2');

const scenario = require(process.argv[2]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-plugin-'));

for (const [rel, value] of Object.entries(scenario.seed?.files || {})) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

// Match plugin/test/helpers.seedCache: an empty v2 table keeps the seeded v1
// task table in charge. Without it the plugin fetches the live v2 config and
// the scenario's expected free pick is replaced by the remote paid pick.
const v2Cache = path.join(dir, '.opencode', '.modelselect-cache', 'model-config-v2-cache.json');
if (!fs.existsSync(v2Cache)) {
  fs.mkdirSync(path.dirname(v2Cache), { recursive: true });
  fs.writeFileSync(v2Cache, JSON.stringify({ fetchedAt: Date.now(), config: {} }));
}

const restoreEnv = isolateAuth(dir);
for (const [k, v] of Object.entries(scenario.seed?.env || {})) process.env[k] = v;

const seen = { switches: [], synthetics: [], promptsOut: [], added: [], decisions: [] };
const providers = new Map();
for (const id of ['opencode', 'opencode-go']) {
  providers.set(id, {
    provider: { id, name: id, activation: 'enabled', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `https://example.test/${id}/v1` }, headers: { 'x-opencode-org-id': 'org-1' } },
    models: new Map([['x', { id: 'x', modelID: 'x', providerID: id, name: 'X' }]]),
  });
}
for (const [pid, models] of Object.entries(scenario.features?.catalogModels || {})) {
  const rec = providers.get(pid);
  if (rec) for (const m of models) rec.models.set(m.id, m);
}

const editorFor = () => ({
  get: (id) => providers.get(id),
  add: ({ info, models }) => {
    providers.set(info.id, { provider: info, models: new Map(models.map((m) => [m.id, m])) });
    seen.added.push(info.id);
  },
  remove: (id) => { providers.delete(id); },
  models: {
    set: (providerID, models) => {
      const rec = providers.get(providerID);
      if (rec) rec.models = new Map(models.map((m) => [m.id, m]));
    },
  },
});

const fakeCtx = {
  options: { tier: 'free', taskType: 'review', ...(scenario.options || {}) },
  location: { directory: dir },
  session: {
    async hook(name, cb) { seen[name] = cb; },
    async switchModel(input) {
      if (scenario.features?.switchModelError) throw new Error('switch unavailable');
      seen.switches.push(input);
      seen.switched = input;
    },
    async synthetic(input) {
      if (scenario.features?.syntheticError) throw new Error('synthetic unavailable');
      seen.synthetics.push(input);
    },
    async prompt(input) { seen.promptsOut.push(input); },
  },
  provider: {
    async transform(cb) { cb(editorFor()); },
  },
};

(async () => {
  try {
    const cleanup = await v2.setup(fakeCtx);
    for (const step of scenario.steps || []) {
      if (step.hook === 'proxy.request') {
        // Exercise the real proxy over HTTP with the upstream replayed from
        // the scenario. `originalFetch` drives the loopback request; the
        // stub only answers the proxy's forwarded call.
        const originalFetch = global.fetch;
        const replies = Array.isArray(step.with.responses) ? step.with.responses : null;
        const upstreamIntercept = step.with.upstreamPath || step.with.path || '/v1/chat/completions';
        let replyIndex = 0;
        seen.proxyFetches = [];
        seen.allProxyFetches = [];
        global.fetch = async (url, init) => {
          const fetchRecord = { url: String(url), init };
          seen.allProxyFetches.push(fetchRecord);
          // The plugin may also refresh its live inventory inside this step;
          // those probes consume scripted replies but are not proxy forwards.
          let isUpstream = false;
          try {
            isUpstream = new URL(fetchRecord.url).pathname.endsWith(upstreamIntercept);
          } catch {
            isUpstream = false;
          }
          if (isUpstream) {
            seen.proxyFetch = fetchRecord;
            seen.proxyFetches.push(fetchRecord);
          }
          const reply = replies
            ? (replies[replyIndex] || replies[replies.length - 1] || {})
            : step.with;
          replyIndex += 1;
          const respBody = reply.response ?? '{}';
          const ct = reply.headers?.['content-type']
            || (String(respBody).startsWith('data:') || String(respBody).startsWith('event:') ? 'text/event-stream' : 'application/json');
          return new Response(respBody, {
            status: reply.status || 200,
            headers: { 'content-type': ct, ...(reply.headers || {}) },
          });
        };
        try {
          const res = await originalFetch(
            `http://127.0.0.1:${cleanup.proxyPort}${step.with.path || '/v1/chat/completions'}`,
            {
              method: step.with.method || 'POST',
              headers: { 'content-type': 'application/json', ...(step.with.headers || {}) },
              body: step.with.body === undefined ? undefined : JSON.stringify(step.with.body),
            },
          );
          seen.proxyStatus = res.status;
          seen.proxyResponse = await res.text();
          const wireBodies = (seen.proxyFetches || []).map((f) => f.init && f.init.body).filter(Boolean);
          seen.proxyWireBodies = wireBodies.map((body) => {
            try {
              return JSON.parse(body);
            } catch {
              return null;
            }
          });
          const body = seen.proxyFetch && seen.proxyFetch.init && seen.proxyFetch.init.body;
          if (body) {
            try {
              seen.proxyWireBody = JSON.parse(body);
            } catch {
              seen.proxyWireBody = null;
            }
          }
        } finally {
          global.fetch = originalFetch;
        }
        continue;
      }
      if (step.hook === 'http.request') {
        const headerMap = {};
        const headers = {
          set: (k, v) => { headerMap[k] = v; },
          delete: (k) => { delete headerMap[k]; },
          get: (k) => headerMap[k],
          has: (k) => k in headerMap,
        };
        const request = { headers, clone: () => ({ text: async () => step.with.requestBody || '' }) };
        await seen['http.request']({ sessionID: step.with.sessionID, model: step.with.model, request });
        seen.headers = headerMap;
        continue;
      }
      const hook = seen[step.hook];
      if (!hook) throw new Error(`no hook registered for step ${step.hook}`);
      const ev = structuredClone(step.with);
      await hook(ev);
      if (step.hook === 'prompt') seen.promptText = typeof ev.prompt === 'string' ? ev.prompt : ev.prompt?.text;
      if (step.hook === 'context') seen.contextModel = ev.model;
      if (step.hook === 'retry') seen.decisions.push(ev.decision ?? null);
    }
    const virtualRec = providers.get('modelselect');
    let catalogMiss = '';
    try {
      catalogMiss = fs.readFileSync(path.join(dir, '.opencode', '.modelselect-cache', 'catalog-miss.json'), 'utf8');
    } catch {
      catalogMiss = '';
    }
    let statusSources = '';
    try {
      const cache = path.join(dir, '.opencode', '.modelselect-cache');
      statusSources = fs.readdirSync(cache)
        .filter((f) => /^status-.*\.json$/.test(f))
        .map((f) => {
          try {
            const st = JSON.parse(fs.readFileSync(path.join(cache, f), 'utf8'));
            return String(st.source || '');
          } catch {
            return '';
          }
        })
        .filter(Boolean)
        .join('\n');
    } catch {
      statusSources = '';
    }
    const out = {
      seen: {
        switched: seen.switched,
        switches: seen.switches,
        synthetics: seen.synthetics,
        promptsOut: seen.promptsOut,
        added: seen.added,
        catalog: [...providers.keys()],
        virtualModels: virtualRec ? [...virtualRec.models.keys()] : [],
        promptText: seen.promptText,
        contextModel: seen.contextModel,
        headers: seen.headers,
        decisions: seen.decisions,
        proxyStatus: seen.proxyStatus,
        proxyFetchUrl: seen.proxyFetch ? seen.proxyFetch.url : undefined,
        proxyFetchUrls: (seen.proxyFetches || []).map((f) => f.url),
        proxyWireModel: seen.proxyWireBody ? seen.proxyWireBody.model : undefined,
        proxyWireModels: (seen.proxyWireBodies || []).map((b) => (b ? b.model : undefined)),
        proxyResponse: seen.proxyResponse,
        catalogMiss,
        statusSources,
      },
      error: null,
    };
    await cleanup?.();
    process.stdout.write('SIMRESULT' + JSON.stringify(out));
  } catch (err) {
    process.stdout.write('SIMRESULT' + JSON.stringify({ seen, error: String(err && err.message) }));
  } finally {
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
