'use strict';

/**
 * Child process for the plugin adapter: boots the real plugin module against
 * a fake OpenCode v2 host, replays the scenario's hook steps, prints one
 * SIMRESULT JSON line. Isolated per scenario (fresh module state, sandboxed
 * HOME, no real auth).
 */

const fs = require('node:fs');
const zlib = require('node:zlib');
const os = require('node:os');
const path = require('node:path');

const { seedCache, isolateAuth } = require('../../plugin/test/helpers');
const { readAutoOrigin } = require('../../plugin/src/shared/status');
const v2 = require('../../plugin/src/v2');

const scenario = require(process.argv[2]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-plugin-'));
const cachePath = path.join(dir, '.opencode', '.modelselect-cache');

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
  fs.writeFileSync(v2Cache, JSON.stringify({ fetchedAt: Date.now(), config: {} }));}

const restoreEnv = isolateAuth(dir);
for (const [k, v] of Object.entries(scenario.seed?.env || {})) process.env[k] = v;

const seen = { switches: [], synthetics: [], promptsOut: [], added: [], decisions: [], allProxyWireModels: [], usageFetches: [] };

// Parse a captured upstream body, gunzipping when the proxy forwarded it
// gzipped, so wire assertions see the JSON the upstream receives.
function parseWireBody(init) {
  if (!init || !init.body) return null;
  try {
    let buf = Buffer.isBuffer(init.body) ? init.body : Buffer.from(String(init.body));
    const encoding = String(init.headers?.['content-encoding'] ?? '').toLowerCase();
    if (encoding.includes('gzip')) buf = zlib.gunzipSync(buf);
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return null;
  }
}

function wirePrefixText(body) {
  const first = body && Array.isArray(body.input) ? body.input[0] : null;
  if (!first || typeof first !== 'object') return null;
  if (typeof first.content === 'string') return first.content;
  if (Array.isArray(first.content)) {
    const part = first.content.find((p) => p && typeof p.text === 'string');
    return part ? part.text : null;
  }
  return null;
}
// Opt-in usage-fetch replay (`features.usageFetch`): stub the quota fetches
// `refreshUsageLimits` makes during a turn hook — the local limits endpoint
// (optionally hung past its abort timeout) and the Zen fallback URL.
const usageFetchSpec = scenario.features?.usageFetch || null;
const originalFetchForUsage = global.fetch;
let usageLimitsDelayed = false;
if (usageFetchSpec) {
  global.fetch = async (url, init) => {
    const u = String(url);
    const isLimits = u.includes('/api/experimental/usage/limits');
    const isZen = usageFetchSpec.zenUrl ? u === usageFetchSpec.zenUrl : false;
    if (!isLimits && !isZen) return originalFetchForUsage(url, init);
    seen.usageFetches.push(u);
    if (isZen) {
      return new Response(JSON.stringify(usageFetchSpec.zenResponse || {}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (usageFetchSpec.limitsDelayMs && !usageLimitsDelayed) {
      usageLimitsDelayed = true;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, usageFetchSpec.limitsDelayMs);
        const signal = init && init.signal;
        if (!signal) return;
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    return new Response('{}', {
      status: usageFetchSpec.limitsStatus || 599,
      headers: { 'content-type': 'application/json' },
    });
  };
}

const providers = new Map();
for (const id of ['opencode', 'opencode-go']) {
  providers.set(id, {
    provider: { id, name: id, activation: 'enabled', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `https://example.test/${id}/v1` }, headers: { 'x-opencode-org-id': 'org-1' } },
    models: new Map([['x', { id: 'x', modelID: 'x', providerID: id, name: 'X' }]]),
  });
}
// Scenario-seeded extra providers (e.g. console-connected externals like
// `console-openrouter`) — mirrors the real host's provider registry.
for (const [pid, rec] of Object.entries(scenario.features?.providers || {})) {
  providers.set(pid, {
    provider: {
      id: pid,
      name: rec.name || pid,
      activation: rec.activation || 'enabled',
      package: rec.package || '@opencode/ai/providers/openai-compatible',
      settings: { baseURL: rec.baseURL || `https://example.test/${pid}/v1` },
      headers: rec.headers || {},
    },
    models: new Map(
      (rec.models || []).map((m) => {
        const id = typeof m === 'string' ? m : m.id;
        return [id, typeof m === 'string' ? { id, modelID: id, providerID: pid, name: id } : { providerID: pid, ...m }];
      }),
    ),
  });
}
for (const [pid, models] of Object.entries(scenario.features?.catalogModels || {})) {
  const rec = providers.get(pid);
  if (rec) for (const m of models) rec.models.set(m.id, m);
}

const editorFor = () => ({
  get: (id) => providers.get(id),
  // ProviderEditor.list(): ProviderRecord[] — what captureUpstream prefers.
  list: () => [...providers.values()].map((rec) => ({ provider: rec.provider, models: rec.models })),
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
  // Hook-provided responses are gated on the serving OpenCode version, the
  // same field for bundled and external servers. Scenarios opt below the
  // 2.4.4 floor with `appVersion`.
  app: { version: scenario.appVersion ?? '2.4.4' },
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
  // In-process model inventory source (`ctx.model.list()`): scenarios opt in
  // with `features.ctxModels`; the default empty list makes the plugin keep
  // its HTTP/file paths, so seeded runtime-inventory.json files stay intact.
  model: {
    async list() { return scenario.features?.ctxModels || []; },
  },
  command: {
    async transform(cb) {
      const editor = { add: (def) => { seen.commandExecute = def && def.execute; } };
      try { await cb(editor); } catch (e) {}
      return true;
    },
  },
};

(async () => {
  try {
    const cleanup = await v2.setup(fakeCtx);
    // Concurrency bookkeeping for `start` / `delay` / `probe` / `awaitPending`
    // steps (see below): a hook launched with `start` may legitimately block
    // on the plugin's per-virtual-id dispatch mutex, so the runner must be
    // able to observe it mid-flight instead of awaiting it inline.
    const pending = [];
    let pendingStarts = 0;
    const virtualApiProbes = {};
    for (const step of scenario.steps || []) {
      if (step.start) {
        const startedHook = seen[step.hook];
        if (!startedHook) throw new Error(`no hook registered for step ${step.hook}`);
        const startedEv = structuredClone(step.with);
        pendingStarts += 1;
        pending.push(
          Promise.resolve()
            .then(() => startedHook(startedEv))
            .finally(() => {
              pendingStarts -= 1;
              if (step.hook === 'context') seen.contextModel = startedEv.model;
              if (step.hook === 'retry') seen.decisions.push(startedEv.decision ?? null);
            }),
        );
        continue;
      }
      if (step.delay !== undefined) {
        await new Promise((resolve) => {
          setTimeout(resolve, step.delay);
        });
        continue;
      }
      if (step.probe) {
        if (step.probeSession) {
          const prov = readAutoOrigin(cachePath, step.probeSession);
          virtualApiProbes[step.probe] = {
            provenance: prov
              ? {
                origin: prov.origin,
                concrete: prov.concrete,
                pendingReturn: prov.pendingReturn,
                failed: prov.failed,
              }
              : null,
          };
          continue;
        }
        const rec = providers.get('modelselect');
        const entry = rec && rec.models.get(step.probeModel || 'auto-free-first');
        const api = entry && entry.api;
        virtualApiProbes[step.probe] = {
          pendingStarts,
          api: api ? { id: api.id, type: api.type, package: api.package } : null,
        };
        continue;
      }
      if (step.awaitPending) {
        await Promise.all(pending.splice(0, pending.length));
        continue;
      }
      if (step.command !== undefined) {
        const exec = seen.commandExecute;
        if (typeof exec !== 'function') throw new Error('no command registered');
        await exec({ sessionID: (step.with && step.with.sessionID) || 's1', prompt: step.command, delivery: step.with && step.with.delivery });
        continue;
      }
      if (step.hook === 'proxy.request') {
        // Exercise the real proxy over HTTP with the upstream replayed from
        // the scenario. `originalFetch` drives the loopback request; the
        // stub only answers the proxy's forwarded call.
        const originalFetch = global.fetch;
        const replies = Array.isArray(step.with.responses) ? step.with.responses : null;
        const upstreamIntercept = step.with.upstreamPath || step.with.path || '/v1/chat/completions';
        let replyIndex = 0;
        let delayedUpstream = false;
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
            // Forwarded request headers (lower-cased) so a scenario can pin
            // the credential the proxy attached for a provider.
            seen.proxyFetchHeaders = Object.fromEntries(
              Object.entries((init && init.headers) || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]),
            );
          }
          // `delayUpstreamMs` hangs the FIRST upstream forward only (probes
          // are unaffected) so a scenario can exercise the proxy's
          // per-attempt timeout: the hung fetch must honour the forwarded
          // abort signal, or the late reply would resolve as a success.
          if (isUpstream && step.with.delayUpstreamMs && !delayedUpstream) {
            delayedUpstream = true;
            await new Promise((resolve, reject) => {
              const timer = setTimeout(resolve, step.with.delayUpstreamMs);
              const signal = init && init.signal;
              if (!signal) return;
              const onAbort = () => {
                clearTimeout(timer);
                reject(new DOMException('aborted', 'AbortError'));
              };
              if (signal.aborted) onAbort();
              else signal.addEventListener('abort', onAbort, { once: true });
            });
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
              body: step.with.rawBody !== undefined
                ? step.with.rawBody
                : (step.with.body === undefined ? undefined : JSON.stringify(step.with.body)),
            },
          );
          seen.proxyStatus = res.status;
          seen.proxyResponse = await res.text();
          seen.proxyWireBodies = (seen.proxyFetches || []).map((f) => parseWireBody(f.init));
          // Across proxy.request steps (each resets proxyWireBodies above):
          // the sticky/failover order is only visible in the whole sequence.
          seen.allProxyWireModels.push(...seen.proxyWireBodies.map((b) => (b ? b.model : undefined)));
          seen.proxyWireBody = parseWireBody(seen.proxyFetch && seen.proxyFetch.init);
        } finally {
          global.fetch = originalFetch;
        }
        continue;
      }
      if (step.hook === 'http.request') {
        const rawBody = step.with.requestBody;
        const body = rawBody === undefined || rawBody === null || rawBody === ''
          ? undefined
          : (typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody));
        const request = new Request('https://example.test/v1/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        });
        const event = {
          sessionID: step.with.sessionID,
          model: step.with.model,
          kind: step.with.kind || 'primary',
          request,
        };
        if (Object.prototype.hasOwnProperty.call(step.with, 'response')) {
          const r = step.with.response;
          event.response = r === null
            ? null
            : new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers || {} });
        }
        // Record any fetch the plugin starts during the hook: an answered
        // request must not reach upstream transport.
        const fetchCalls = [];
        const originalFetch = global.fetch;
        global.fetch = async (...callArgs) => {
          fetchCalls.push(String(callArgs[0]));
          return originalFetch(...callArgs);
        };
        try {
          await seen['http.request'](event);
        } finally {
          global.fetch = originalFetch;
        }
        const headerMap = {};
        for (const [k, v] of event.request.headers.entries()) headerMap[k] = v;
        let requestBodyModel;
        let requestBodyPreviousResponseId;
        try {
          const parsedRequest = JSON.parse(await event.request.clone().text());
          requestBodyModel = parsedRequest.model;
          requestBodyPreviousResponseId = parsedRequest.previous_response_id ?? null;
        } catch {
          requestBodyModel = undefined;
        }
        const statusName = String(step.with.sessionID ?? 'default').replace(/[^A-Za-z0-9-_]/g, '_').slice(0, 128) || 'default';
        let status = null;
        try {
          status = JSON.parse(fs.readFileSync(path.join(dir, '.opencode', '.modelselect-cache', `status-${statusName}.json`), 'utf8'));
        } catch {
          status = null;
        }
        seen.httpSteps = seen.httpSteps || [];
        seen.httpSteps.push({
          headers: headerMap,
          requestBodyModel,
          requestBodyPreviousResponseId,
          responseStatus: event.response && typeof event.response.status === 'number' ? event.response.status : null,
          responseBody: event.response && typeof event.response.clone === 'function'
            ? await event.response.clone().text()
            : null,
          fetchCount: fetchCalls.length,
          statusUpdatedAt: status ? status.updatedAt : null,
          statusSource: status ? status.source : null,
          statusModel: status ? status.model : null,
        });
        seen.headers = headerMap;
        continue;
      }
      const hook = seen[step.hook];
      if (!hook) throw new Error(`no hook registered for step ${step.hook}`);
      const ev = structuredClone(step.with);
      // http.response bodies are classified from the real response text:
      // build a Response when the scenario supplies one.
      if (step.hook === 'http.response' && ev.response && typeof ev.response.body === 'string') {
        const r = ev.response;
        ev.response = new Response(r.body, { status: r.status ?? 200, headers: r.headers || {} });
      }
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
    let freeQuota = '';
    try {
      freeQuota = fs.readFileSync(path.join(dir, '.opencode', '.modelselect-cache', 'free-quota.json'), 'utf8');
    } catch {
      freeQuota = '';
    }
    let runtimeInventory = '';
    try {
      runtimeInventory = fs.readFileSync(path.join(cachePath, 'runtime-inventory.json'), 'utf8');
    } catch {
      runtimeInventory = '';
    }
    let exclusionLog = '';
    try {
      exclusionLog = fs.readFileSync(path.join(dir, '.opencode', '.modelselect-cache', 'exclusion-log.json'), 'utf8');
    } catch {
      exclusionLog = '';
    }
    let usageLimits = '';
    try {
      usageLimits = fs.readFileSync(path.join(cachePath, 'usage-limits.json'), 'utf8');
    } catch {
      usageLimits = '';
    }
    let statusSources = '';
    let statusLimits = '';
    let statusRefusalSources = '';
    try {
      const cache = path.join(dir, '.opencode', '.modelselect-cache');
      const statuses = fs.readdirSync(cache)
        .filter((f) => /^status-.*\.json$/.test(f))
        .map((f) => {
          try {
            return JSON.parse(fs.readFileSync(path.join(cache, f), 'utf8'));
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      statusSources = statuses.map((st) => String(st.source || '')).filter(Boolean).join('\n');
      statusLimits = JSON.stringify(statuses
        .filter((st) => st.limits && typeof st.limits === 'object')
        .map((st) => ({ model: st.model ?? null, limits: st.limits })));
      statusRefusalSources = statuses.map((st) => String(st.refusalSource || '')).filter(Boolean).join('\n');
    } catch {
      statusSources = '';
      statusLimits = '';
      statusRefusalSources = '';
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
        virtualModelLimits: virtualRec
          ? Object.fromEntries(
              [...virtualRec.models.entries()].map(([id, m]) => [
                id,
                m && m.limit && typeof m.limit === 'object'
                  ? { context: m.limit.context, output: m.limit.output }
                  : null,
              ]),
            )
          : {},
        promptText: seen.promptText,
        contextModel: seen.contextModel,
        headers: seen.headers,
        httpSteps: seen.httpSteps,
        decisions: seen.decisions,
        virtualApiProbes,
        proxyStatus: seen.proxyStatus,
        proxyFetchUrl: seen.proxyFetch ? seen.proxyFetch.url : undefined,
        proxyFetchUrls: (seen.proxyFetches || []).map((f) => f.url),
        proxyFetchHeaders: seen.proxyFetchHeaders,
        proxyWireModel: seen.proxyWireBody ? seen.proxyWireBody.model : undefined,
        proxyWirePrefixTexts: (seen.proxyWireBodies || []).map((b) => wirePrefixText(b)),
        proxyWireModels: (seen.proxyWireBodies || []).map((b) => (b ? b.model : undefined)),
        proxyWireModelsAll: seen.allProxyWireModels,
        proxyResponse: seen.proxyResponse,
        catalogMiss,
        statusSources,
        statusLimits,
        statusRefusalSources,
        freeQuota,
        runtimeInventory,
        exclusionLog,
        usageLimits,
        usageFetches: seen.usageFetches,
      },
      error: null,
    };
    await cleanup?.();
    process.stdout.write('SIMRESULT' + JSON.stringify(out));
  } catch (err) {
    process.stdout.write('SIMRESULT' + JSON.stringify({ seen, error: String(err && err.message) }));
  } finally {
    if (usageFetchSpec) global.fetch = originalFetchForUsage;
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
