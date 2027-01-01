'use strict';

/**
 * v2 single virtual provider (`modelselect/auto-free-first` +
 * `modelselect/auto-go-first`) + `/modelselect` command.
 *
 * - Registration is unconditional (every host) via `editor.add`: one
 *   `modelselect` provider pointing at the plugin's localhost proxy, with
 *   one model per auto-preference. Replays stay idempotent (remove + add).
 * - A virtual pick is the routing switch: routes every turn, the session
 *   model is never mutated to a real pick and never persisted
 *   (switchModel must never fire — dispatch always flows through the
 *   proxy, which forwards to the real base).
 * - The `http.request` hook stamps the resolved pick into
 *   `x-modelselect-*` headers + body per attempt — resolving on the spot
 *   when no pick exists and re-resolving under a fresh exhaustion latch.
 * - Free-exhaustion on a virtual session arms the forced retry; the retry
 *   re-resolves through the same headers, where the fresh latch prefers
 *   go. The session model itself never moves.
 * - The command prints status / toggles the router sync (`sync on|off`),
 *   preferring synthetic output (no model turn).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const v2 = require('../src/v2.js');
const { seedCache, isolateAuth } = require('./helpers');
const { resolveModel, normalizeOptions } = require('../src/shared/select');
const { SESSION_MAP_FILE } = require('../src/shared/host');
const { readRoutingSync, readAutoOrigin, readModelselectDisabled } = require('../src/shared/status');
const { isFreeQuotaFresh, markFreeQuota } = require('../src/shared/freequota');

const CACHE = (dir) => path.join(dir, '.opencode', '.modelselect-cache');
const FREE = { providerID: 'modelselect', id: 'auto-free-first' };
const GO = { providerID: 'modelselect', id: 'auto-go-first' };
// The six picker variants both virtual models register (literal, not derived:
// the assertion must catch accidental shape changes in v2.js). Wire values
// are clamped to the upstream-accepted set: xhigh->high, minimal->low.
const EXPECTED_VARIANTS = [
  { id: 'default' },
  { id: 'minimal', settings: { reasoningEffort: 'low' }, body: { reasoning_effort: 'low' } },
  { id: 'low', settings: { reasoningEffort: 'low' }, body: { reasoning_effort: 'low' } },
  { id: 'medium', settings: { reasoningEffort: 'medium' }, body: { reasoning_effort: 'medium' } },
  { id: 'high', settings: { reasoningEffort: 'high' }, body: { reasoning_effort: 'high' } },
  { id: 'xhigh', settings: { reasoningEffort: 'high' }, body: { reasoning_effort: 'high' } },
];

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-virt-'));
}

/** Catalog with a free and a paid candidate, so failover has somewhere to go. */
function seedRoutedCatalog(dir) {
  fs.mkdirSync(CACHE(dir), { recursive: true });
  fs.writeFileSync(
    path.join(CACHE(dir), 'provider-catalog-cache.json'),
    JSON.stringify({
      fetchedAt: Date.now(),
      catalog: {
        models: [
          { provider: 'opencode', id: 'free-a', blended_cost: 0, context: 200000 },
          { provider: 'opencode-go', id: 'paid-a', blended_cost: 0.1, context: 200000 },
        ],
      },
    }),
  );
}

/** Pin MODELSELECT_OPENCHAMBER for one test; returns a restore function. */
function isolateOpenChamberEnv(value) {
  const saved = process.env.MODELSELECT_OPENCHAMBER;
  if (value === undefined) delete process.env.MODELSELECT_OPENCHAMBER;
  else process.env.MODELSELECT_OPENCHAMBER = value;
  return () => {
    if (saved === undefined) delete process.env.MODELSELECT_OPENCHAMBER;
    else process.env.MODELSELECT_OPENCHAMBER = saved;
  };
}

function writeMap(dir, sessions) {
  fs.mkdirSync(CACHE(dir), { recursive: true });
  fs.writeFileSync(path.join(CACHE(dir), SESSION_MAP_FILE), JSON.stringify({ version: 1, sessions }));
}

/**
 * Boot v2 with a fake ctx. `features.syntheticError` makes synthetic
 * delivery throw (exercises the prompt fallback). The provider mock is a
 * stateful catalog shared across transform replays, like the real one.
 */
async function setupV2(dir, options = {}, features = {}) {
  const seen = { switches: [], synthetics: [], promptsOut: [], added: [], disposedHooks: [], disposedTransforms: 0 };
  const providers = new Map();
  for (const id of ['opencode', 'opencode-go']) {
    providers.set(id, {
      provider: {
        id,
        name: id,
        activation: 'enabled',
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: `https://example.test/${id}/v1` },
        headers: { 'x-opencode-org-id': 'org-1' },
      },
      models: new Map([['x', { id: 'x', modelID: 'x', providerID: id, name: 'X' }]]),
    });
  }
  // Extra live-catalog models (e.g. a pick carrying a host provider-id
  // package instead of an AI SDK package).
  if (features.catalogModels) {
    for (const [pid, models] of Object.entries(features.catalogModels)) {
      const rec = providers.get(pid);
      if (rec) for (const m of models) rec.models.set(m.id, m);
    }
  }
  const fakeCtx = {
    options: { tier: 'free', taskType: 'review', ...options },
    location: { directory: dir },
    // Hook-provided responses are a 2.4.4+ surface. Tests opt into a lower
    // version through `features.appVersion` to exercise the floor.
    app: { version: features.appVersion ?? '2.4.4' },
    session: {
      async hook(name, cb) {
        seen[name] = cb;
        // Disposable registration (like the real host may return): proves
        // cleanup disposes session-hook registrations it captured.
        return { dispose: async () => { seen.disposedHooks.push(name); } };
      },
      async switchModel(input) {
        const fail = typeof features.switchModelError === 'function'
          ? features.switchModelError(input)
          : features.switchModelError;
        if (fail) throw new Error('switch unavailable');
        seen.switches.push(input);
      },
      async synthetic(input) {
        if (features.syntheticError) throw new Error('synthetic unavailable');
        seen.synthetics.push(input);
      },
      async prompt(input) {
        seen.promptsOut.push(input);
      },
    },
  };
  if (features.provider !== false) {
    const cbs = [];
    const editorFor = () => ({
      get:
        features.providerGet === false
          ? undefined
          : (id) => providers.get(id),
      add: ({ info, models }) => {
        providers.set(info.id, {
          provider: info,
          models: new Map(models.map((m) => [m.id, m])),
        });
        seen.added.push(info.id);
      },
      remove: (id) => {
        providers.delete(id);
      },
      models: {
        set: (providerID, models) => {
          const rec = providers.get(providerID);
          if (rec) rec.models = new Map(models.map((m) => [m.id, m]));
          seen.modelsSet = { providerID, models };
        },
      },
    });
    const runCb = (cb) => cb(editorFor());
    fakeCtx.provider = {
      async transform(cb) {
        cbs.push(cb);
        seen.providerTransforms = (seen.providerTransforms || 0) + 1;
        runCb(cb);
        return { dispose: async () => { seen.disposedTransforms += 1; } };
      },
    };
    if (features.providerReload) {
      fakeCtx.provider.reload = async () => {
        seen.reloads = (seen.reloads || 0) + 1;
        for (const cb of cbs) runCb(cb);
      };
    }
    seen.catalog = providers;
  }
  if (features.command !== false) {
    fakeCtx.command = {
      async transform(cb) {
        const defs = [];
        cb({ add: (x) => defs.push(x) });
        seen.commandDef = defs[0];
      },
    };
  }
  seen.ctx = fakeCtx;
  seen.originalSwitchModel = fakeCtx.session.switchModel;
  const cleanup = await v2.setup(fakeCtx);
  seen.cleanup = cleanup;
  return seen;
}

/** Temp dir + isolated env/HOME/auth with a guaranteed cleanup. */
function withIsolation(envValue) {
  const dir = tmp();
  const restoreEnv = isolateOpenChamberEnv(envValue);
  const restoreAuth = isolateAuth(dir);
  return {
    dir,
    restore() {
      restoreAuth();
      restoreEnv();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('virtual provider registration', () => {
  it('registers modelselect with one model per auto-preference plus the small anchor', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir);
      const rec = seen.catalog.get('modelselect');
      assert.ok(rec, 'modelselect provider registered');
      assert.match(rec.provider.settings.baseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/, 'points at the localhost proxy');
      assert.equal(rec.provider.package, '@opencode/ai/providers/openai-compatible');
      assert.equal(rec.provider.headers['x-opencode-org-id'], 'org-1', 'live org headers carried over');
      const models = [...rec.models.values()];
      assert.equal(models.length, 14, 'fourteen virtual anchors');
      const free = rec.models.get('auto-free-first');
      const go = rec.models.get('auto-go-first');
      const small = rec.models.get('auto-small');
      const rosetta = rec.models.get('auto-rosetta');
      assert.ok(free && go && small && rosetta);
      assert.equal(free.modelID, 'auto-free-first');
      assert.equal(free.providerID, 'modelselect');
      assert.equal(free.name.length > 0, true);
      assert.deepEqual(free.capabilities, { tools: true, input: ['text', 'image', 'pdf'], output: ['text'] });
      assert.deepEqual(free.variants, EXPECTED_VARIANTS, 'six thinking-level picker variants');
      assert.deepEqual(go.variants, EXPECTED_VARIANTS, 'the other anchors offer the levels too');
      assert.deepEqual(small.variants, EXPECTED_VARIANTS, 'auto-small offers the levels too');
      assert.equal(small.enabled, true);
      assert.deepEqual(small.limit, { context: 0, output: 0 }, 'schema-valid unknown limit, never a missing one');
      assert.deepEqual(rosetta.variants, EXPECTED_VARIANTS, 'auto-rosetta offers the levels too');
      assert.equal(rosetta.enabled, true);
      assert.deepEqual(rosetta.limit, { context: 0, output: 0 }, 'schema-valid unknown limit, never a missing one');
      assert.deepEqual(rosetta.api, { id: 'auto-rosetta', type: 'aisdk', package: '@ai-sdk/openai' }, 'auto-rosetta presents as Responses to OpenCode');
      assert.deepEqual(free.time, { released: 0 });
      assert.deepEqual(free.cost, []);
      assert.equal(free.status, 'active');
      assert.equal(free.enabled, true);
      assert.deepEqual(free.limit, { context: 0, output: 0 }, 'no invented window: the unknown box');
      assert.deepEqual(go.limit, { context: 0, output: 0 }, 'no invented window: the unknown box');
      assert.ok(seen.commandDef, 'command registered');
      assert.equal(seen.commandDef.name, 'modelselect');
    } finally {
      iso.restore();
    }
  });

  it('stays idempotent across transform replays (remove + add)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);
      const rec = () => seen.catalog.get('modelselect');
      assert.equal(rec().models.size, 14);
      // The per-turn api sync replays a transform over the catalog.
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.equal(rec().models.size, 14, 'still the fourteen virtual models');
      assert.equal(seen.added.filter((id) => id === 'modelselect').length, 1, 'registered once');
    } finally {
      iso.restore();
    }
  });

  it('refines the virtual limit to the picked model window', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode-go/paid-a', free: 'opencode/free-a' } } });
      fs.writeFileSync(
        path.join(CACHE(iso.dir), 'provider-catalog-cache.json'),
        JSON.stringify({
          fetchedAt: Date.now(),
          catalog: {
            models: [
              { provider: 'opencode', id: 'free-a', context: 111111, output: 4096 },
              { provider: 'opencode-go', id: 'paid-a', context: 222222, output: 8192 },
            ],
          },
        }),
      );
      const seen = await setupV2(iso.dir);
      const rec = () => seen.catalog.get('modelselect');
      assert.deepEqual(rec().models.get('auto-free-first').limit, { context: 0, output: 0 }, 'unknown before a pick');
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.deepEqual(
        rec().models.get('auto-free-first').limit,
        { context: 111111, output: 4096 },
        'the picked model window replaces the unknown box',
      );
      assert.deepEqual(
        rec().models.get('auto-go-first').limit,
        { context: 0, output: 0 },
        'an anchor without a pick keeps the unknown box',
      );
    } finally {
      iso.restore();
    }
  });

  it('pins preferences per virtual model id and forces auto-small onto small-model', () => {
    assert.equal(v2.preferenceForVirtualId('auto-free-first'), 'free-first');
    assert.equal(v2.preferenceForVirtualId('auto-go-first'), 'go-first');
    assert.equal(v2.preferenceForVirtualId('auto-small', 'go-first'), 'go-first', 'inherits configuration');
    assert.equal(v2.preferenceForVirtualId('auto-rosetta', 'go-first'), 'go-first', 'auto-rosetta inherits configuration');
    assert.equal(v2.taskTypeForVirtualId('auto-small', 'review'), 'small-model');
    assert.equal(v2.taskTypeForVirtualId('auto-free-first', 'review'), 'review');
    assert.equal(v2.taskTypeForVirtualId('auto-rosetta', 'review'), 'review', 'auto-rosetta keeps task type');
    assert.ok(v2.isVirtualRef({ providerID: 'modelselect', id: 'auto-free-first' }));
    assert.ok(v2.isVirtualRef({ providerID: 'modelselect', id: 'auto-go-first' }));
    assert.ok(v2.isVirtualRef({ providerID: 'modelselect', id: 'auto-small' }));
    assert.ok(v2.isVirtualRef({ providerID: 'modelselect', id: 'auto-rosetta' }));
    assert.equal(v2.isVirtualRef({ providerID: 'opencode', id: 'auto' }), false, 'old anchors are not virtual');
    assert.equal(v2.isVirtualRef({ providerID: 'modelselect', id: 'other' }), false);
  });

  it('setup works without a provider api (resolving still runs)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir, {}, { provider: false });
      const e = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e);
      assert.deepEqual(e.model, FREE, 'session model untouched');
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.model, 'f/b');
    } finally {
      iso.restore();
    }
  });

  it('registers even when a fresh session-map entry says OpenChamber (always visible)', async () => {
    const iso = withIsolation(undefined);
    try {
      writeMap(iso.dir, { ses_openchamber: Date.now() });
      const seen = await setupV2(iso.dir);
      assert.ok(seen.catalog.get('modelselect'), 'virtual provider registered under OpenChamber too');
    } finally {
      iso.restore();
    }
  });

  it('virtualLimitFor derives gateway limits without inventing a fallback', () => {
    assert.deepEqual(
      v2.virtualLimitFor([{ id: 'big', limit: { context: 5000000, output: 64000 } }]),
      { context: 5000000, output: 64000 },
    );
    assert.deepEqual(
      v2.virtualLimitFor([{ id: 'gw', context_length: 400000, max_completion_tokens: 32000 }]),
      { context: 400000, output: 32000 },
    );
    assert.deepEqual(v2.virtualLimitFor([{ id: 'tiny', limit: { context: 64000, output: 8000 } }]), { context: 64000, output: 8000 });
    assert.deepEqual(v2.virtualLimitFor([]), { context: null, output: null });
  });
});

describe('thinking levels (task default, manual variant wins)', () => {
  function httpEvent(sessionID, model, bodyModel) {
    return {
      sessionID,
      model,
      kind: 'primary',
      request: new Request('https://opencode.ai/inference/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: bodyModel, messages: [] }),
      }),
    };
  }

  function virtualEntry(seen, id = 'auto-free-first') {
    return seen.catalog.get('modelselect').models.get(id);
  }

  it('syncs the task think hint onto the virtual entry as the dispatch default', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'high' } } });
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);

      const entry = virtualEntry(seen);
      assert.equal(entry.settings.reasoningEffort, 'high', 'settings carry the task hint');
      assert.equal(entry.body.reasoning_effort, 'high', 'body carries the raw passthrough');
      // Wanted state is keyed per virtual id: the sibling stays untouched.
      const go = virtualEntry(seen, 'auto-go-first');
      assert.equal(go.settings, undefined, 'sibling gets no default until it routes');
      assert.equal(go.body, undefined);
      assert.deepEqual(e1.model, FREE, 'session ref untouched');
    } finally {
      iso.restore();
    }
  });

  it('clears a stale think hint when the task moves to default/absent', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);

      // Absent think: no effort is forced at all.
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.equal(virtualEntry(seen).settings, undefined, 'absent think forces nothing');
      assert.equal(virtualEntry(seen).body, undefined);

      // Config gains a concrete hint: next turn applies it.
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'medium' } } });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.equal(virtualEntry(seen).settings.reasoningEffort, 'medium');

      // Explicit `default` think: the forced hint must disappear again.
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'default' } } });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const entry = virtualEntry(seen);
      assert.equal(entry.settings, undefined, 'stale reasoningEffort cleared');
      assert.equal(entry.body, undefined, 'stale reasoning_effort cleared');
    } finally {
      iso.restore();
    }
  });

  it('records a manual picker variant in status without touching the task default', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'high' } } });
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE, variant: 'low' }, messages: [], agent: 'review' };
      await seen.context(e1);

      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.think, 'high', 'task default stays recorded');
      assert.equal(st.variant, 'low', 'manual override recorded alongside');
      // The catalog default stays the task hint — the host merges the session
      // ref's variant overlay over it at dispatch time, so the plugin must
      // not pre-apply the manual choice.
      assert.equal(virtualEntry(seen).settings.reasoningEffort, 'high');
      assert.deepEqual(e1.model, { ...FREE, variant: 'low' }, 'ref (incl. variant) never mutated');

      // Unknown variant ids normalize to null for display (the host fails the
      // dispatch itself with VariantUnavailable — nothing to record here).
      // s1's turn dispatches first: that ends its hold on the shared
      // `auto-free-first` catalog entry, so s2's turn can re-point it (see
      // the virtual dispatch mutex in v2.js).
      await seen['http.request'](httpEvent('s1', { ...FREE }, 'f/b'));
      const e2 = { sessionID: 's2', model: { ...FREE, variant: 'banana' }, messages: [], agent: 'review' };
      await seen.context(e2);
      const st2 = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s2.json'), 'utf8'));
      assert.equal(st2.variant, null);
    } finally {
      iso.restore();
    }
  });

  it('syncs the think default from a title-first dispatch (no context turn yet)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/ga', free: 'opencode/fb', think: 'xhigh' } } });
      const seen = await setupV2(iso.dir);

      const h = httpEvent('s9', { ...FREE }, 'auto-free-first');
      await seen['http.request'](h);
      const body = JSON.parse(await h.request.text());
      assert.equal(body.model, 'fb', 'live pick stamped');
      assert.equal(virtualEntry(seen).settings.reasoningEffort, 'high', 'resolve-on-the-spot syncs the clamped default');
      assert.equal(body.reasoning_effort, undefined, 'task default rides the catalog, not a body rewrite');
    } finally {
      iso.restore();
    }
  });

  it('clamps minimal to low on the wire (provider rejects minimal)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'minimal' } } });
      const seen = await setupV2(iso.dir);

      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const entry = virtualEntry(seen);
      assert.equal(entry.settings.reasoningEffort, 'low');
      assert.equal(entry.body.reasoning_effort, 'low');
    } finally {
      iso.restore();
    }
  });

  it('suggestOnly reports think/variant in status but never patches the catalog', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b', think: 'high' } } });
      const seen = await setupV2(iso.dir, { suggestOnly: true });
      const e1 = { sessionID: 's1', model: { ...FREE, variant: 'medium' }, messages: [], agent: 'review' };
      const origLog = console.log;
      console.log = () => {};
      try {
        await seen.context(e1);
      } finally {
        console.log = origLog;
      }
      assert.equal(virtualEntry(seen).settings, undefined, 'trial mode changes nothing in the catalog');
      assert.equal(virtualEntry(seen).body, undefined);
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.think, 'high', 'reporting still works in trial mode');
      assert.equal(st.variant, 'medium');
    } finally {
      iso.restore();
    }
  });
});

describe('virtual wire compatibility (reasoning carry-over)', () => {
  const virtualEntry = (seen, id = 'auto-free-first') => seen.catalog.get('modelselect').models.get(id);

  it('copies the real pick catalog compatibility onto the virtual entry', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/g', free: 'opencode/thinker-free' } } });
      const seen = await setupV2(iso.dir);
      const compatibility = {
        reasoningField: 'reasoning_content',
        requireReasoning: true,
        maxTokensField: 'max_completion_tokens',
      };
      seen.catalog.get('opencode').models.set('thinker-free', {
        id: 'thinker-free',
        modelID: 'thinker-free',
        providerID: 'opencode',
        compatibility,
      });

      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      assert.deepEqual(virtualEntry(seen).compatibility, compatibility, 'every real compatibility field carried over');
    } finally {
      iso.restore();
    }
  });

  it('derives requireReasoning for a deepseek pick the catalog does not describe', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/g', free: 'opencode/deepseek-v4.1-flash-free' } } });
      const seen = await setupV2(iso.dir);

      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      assert.deepEqual(
        virtualEntry(seen).compatibility,
        { requireReasoning: true },
        'replayed assistant turns must always carry reasoning_content',
      );
      assert.equal(
        virtualEntry(seen, 'auto-go-first').compatibility,
        undefined,
        'the sibling virtual model stays untouched',
      );
    } finally {
      iso.restore();
    }
  });

  it('clears a stale compatibility when the pick no longer needs one', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/g', free: 'opencode/deepseek-v4.1-flash-free' } } });
      const seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.deepEqual(virtualEntry(seen).compatibility, { requireReasoning: true });

      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/g', free: 'opencode/plain-free' } } });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      assert.equal(virtualEntry(seen).compatibility, undefined, 'stale requireReasoning is dropped');
    } finally {
      iso.restore();
    }
  });
});

describe('/modelselect command', () => {
  it('prints routing-sync, host/source and a no-status hint via synthetic output', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir);
      await seen.commandDef.execute({ sessionID: 's1', prompt: { text: '' }, delivery: 'steer' });
      assert.equal(seen.synthetics.length, 1);
      assert.equal(seen.promptsOut.length, 0, 'status reads never cost a model turn');
      const text = seen.synthetics[0].text;
      assert.match(text, /routing-sync=on/);
      assert.match(text, /host=standalone \(source=default\)/);
      assert.match(text, /pick=persisted/);
      assert.match(text, /no status yet/);
    } finally {
      iso.restore();
    }
  });

  it('help lists every command without changing session or routing state', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir);
      await seen.commandDef.execute({ sessionID: 's1', prompt: 'sync off' });
      await seen.commandDef.execute({ sessionID: 's1', prompt: 'off' });
      const switches = seen.switches.length;
      for (const prompt of ['help', { text: 'modelselect HELP' }]) {
        await seen.commandDef.execute({ sessionID: 's1', prompt });
        const text = seen.synthetics.at(-1).text;
        for (const command of ['help', 'off', 'on', 'sync on|off', 'doctor', 'wait [provider/model] [duration]', 'wait stop', 'recorder start', 'recorder pick <N|ref>', 'recorder list', 'recorder status', 'recorder done [notes] [--issue]']) {
          assert.ok(text.includes(`/modelselect ${command}`), command);
        }
        assert.match(text, /alias: disable/);
        assert.match(text, /alias: enable/);
        assert.equal(readRoutingSync(CACHE(iso.dir)), false);
        assert.equal(readModelselectDisabled(CACHE(iso.dir), 's1'), true);
      }
      assert.equal(seen.synthetics.length, 4);
      assert.equal(seen.promptsOut.length, 0, 'help uses synthetic output, not a model turn');
      assert.equal(seen.switches.length, switches, 'help never switches models');
    } finally {
      iso.restore();
    }
  });

  it('sync on|off argument writes routing-sync.json', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir);

      await seen.commandDef.execute({ sessionID: 's1', prompt: { text: 'modelselect sync off' }, delivery: 'steer' });
      assert.equal(readRoutingSync(CACHE(iso.dir)), false);
      assert.match(seen.synthetics[0].text, /router sync → off/);

      await seen.commandDef.execute({ sessionID: 's1', prompt: { text: 'modelselect sync on' }, delivery: 'steer' });
      assert.equal(readRoutingSync(CACHE(iso.dir)), true);
      assert.match(seen.synthetics[1].text, /router sync → on/);
    } finally {
      iso.restore();
    }
  });

  it('rejects unknown arguments with usage text', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir);
      await seen.commandDef.execute({ sessionID: 's1', prompt: 'banana', delivery: 'steer' });
      assert.match(seen.synthetics[0].text, /unknown argument 'banana' — use \/modelselect help/);
      assert.equal(readRoutingSync(CACHE(iso.dir)), true, 'routing-sync untouched');
    } finally {
      iso.restore();
    }
  });

  it('off disables the session, switches off a virtual anchor, and on re-enables', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);
      // Make the session virtual and resolve a concrete pick.
      await seen.context({ sessionID: 's1', agent: 'review', model: { ...FREE }, messages: [] });
      assert.equal(seen.switches.length, 0, 'virtual routing never switchModels');

      await seen.commandDef.execute({ sessionID: 's1', prompt: 'off', delivery: 'steer' });
      assert.equal(readModelselectDisabled(CACHE(iso.dir), 's1'), true);
      assert.match(seen.synthetics.at(-1).text, /off for this session/);
      assert.equal(seen.switches.length, 1, 'off switches session to a concrete model');
      assert.deepEqual(seen.switches[0].model, { providerID: 'f', id: 'b' });

      // While disabled, a virtual context must not route/restore; the defensive
      // "leave virtual anchor" switch may fire (safety net), but no routing/status.
      const statusFile = path.join(CACHE(iso.dir), 'status-s1.json');
      const before = fs.existsSync(statusFile) ? fs.readFileSync(statusFile, 'utf8') : null;
      await seen.context({ sessionID: 's1', agent: 'review', model: { ...FREE }, messages: [] });
      const after = fs.existsSync(statusFile) ? fs.readFileSync(statusFile, 'utf8') : null;
      assert.equal(after, before, 'no routing status write while disabled');
      for (const sw of seen.switches) assert.deepEqual(sw.model, { providerID: 'f', id: 'b' });

      await seen.commandDef.execute({ sessionID: 's1', prompt: 'on', delivery: 'steer' });
      assert.equal(readModelselectDisabled(CACHE(iso.dir), 's1'), false);
      assert.match(seen.synthetics.at(-1).text, /on for this session/);
    } finally {
      iso.restore();
    }
  });

  it('off cancels an armed wait and keeps disabled state persistent', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);
      const cacheDir = CACHE(iso.dir);
      // Simulate an already-armed wait (pending failover retry/wake).
      fs.mkdirSync(cacheDir, { recursive: true });
      const waitFile = path.join(cacheDir, 'wait-s1.json');
      fs.writeFileSync(waitFile, JSON.stringify({
        ref: 'opencode-go/x',
        phase: 'armed',
        chain: ['opencode-go/x'],
        eligible: true,
        startedAt: Date.now(),
        deadline: Date.now() + 60000,
        nextWakeAt: Date.now() + 1000,
      }));
      assert.equal(fs.existsSync(waitFile), true, 'wait armed before off');

      await seen.commandDef.execute({ sessionID: 's1', prompt: 'off', delivery: 'steer' });
      assert.equal(readModelselectDisabled(cacheDir, 's1'), true, 'disabled persisted');
      assert.equal(fs.existsSync(waitFile), false, 'off cancels pending wait');

      // A retry/failover hook after off must not override manual selection.
      const switchesBefore = seen.switches.length;
      const retryEvent = {
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'x' },
        error: { statusCode: 429, message: 'rate limit' },
        decision: {},
      };
      if (typeof seen.retry === 'function') {
        await seen.retry(retryEvent);
      }
      if (typeof seen['http.response'] === 'function') {
        await seen['http.response']({ sessionID: 's1', status: 429, model: { providerID: 'opencode-go', id: 'x' } });
      }
      assert.equal(seen.switches.length, switchesBefore, 'no model switch after off');
      assert.notEqual(retryEvent.decision?.retry, true, 'no forced retry after off');

      await seen.commandDef.execute({ sessionID: 's1', prompt: 'on', delivery: 'steer' });
      assert.equal(readModelselectDisabled(cacheDir, 's1'), false);
      assert.equal(fs.existsSync(waitFile), false, 're-enable does not resurrect wait');
    } finally {
      iso.restore();
    }
  });

  it('falls back to a steered prompt when synthetic delivery fails', async () => {
    const iso = withIsolation(undefined);
    try {
      const seen = await setupV2(iso.dir, {}, { syntheticError: true });
      await seen.commandDef.execute({ sessionID: 's1', prompt: '', delivery: 'queue' });
      assert.equal(seen.synthetics.length, 0);
      assert.equal(seen.promptsOut.length, 1);
      assert.match(seen.promptsOut[0].text, /routing-sync=on/);
      assert.equal(seen.promptsOut[0].delivery, 'queue');
    } finally {
      iso.restore();
    }
  });
});

describe('virtual routing', () => {
  it('resolves the pick without touching the session model or persisting', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.deepEqual(e1.model, FREE, 'session stays on its virtual anchor');
      assert.deepEqual(seen.switches, [], 'switchModel never fires');

      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.taskType, 'review');
      assert.equal(st.model, 'f/b');

      // Turn 2 still starts from the virtual pick: the session model was
      // never moved, so it re-routes every turn.
      const e2 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e2);
      assert.deepEqual(e2.model, FREE);
      assert.deepEqual(seen.switches, [], 'still no persistence on turn 2');
    } finally {
      iso.restore();
    }
  });

  it('each virtual model pins its auto-preference under tier auto', async () => {
    const iso = withIsolation(undefined);
    try {
      // usageUrl refuses immediately: the quota probe degrades to null
      // without network, so free-first falls to free and go-first to go.
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const opts = { tier: 'auto', token: 'probe-pref-1', usageUrl: 'http://127.0.0.1:1/' };
      const seen = await setupV2(iso.dir, opts);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const st1 = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st1.tier, 'free');
      assert.equal(st1.model, 'f/b');

      const e2 = { sessionID: 's2', model: { ...GO }, messages: [], agent: 'review' };
      await seen.context(e2);
      const st2 = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s2.json'), 'utf8'));
      assert.equal(st2.tier, 'go');
      assert.equal(st2.model, 'g/a');
      assert.deepEqual(seen.switches, []);
    } finally {
      iso.restore();
    }
  });

  it('aux requests (title/compaction/generate) follow the last virtual pick untouched', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'g/a', free: 'f/b' }, generic: { go: 'g/a', free: 'f/b' } },
      });
      const seen = await setupV2(iso.dir);

      // No primary turn yet (title usually runs first): the aux hook
      // resolves a pick on the spot without moving the session model.
      const early = { sessionID: 's9', model: { ...FREE } };
      await seen.title(early);
      assert.deepEqual(early.model, FREE, 'aux never mutates the session model');

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);

      for (const name of ['title', 'compaction', 'generate']) {
        const e = { sessionID: 's1', model: { ...FREE } };
        await seen[name](e);
        assert.deepEqual(e.model, FREE, `${name} leaves the anchor alone`);
      }
      assert.deepEqual(seen.switches, []);

      // Non-virtual sessions keep their own models here.
      const other = { sessionID: 's2', model: { providerID: 'opencode', id: 'x' } };
      await seen.title(other);
      assert.equal(other.model.id, 'x');
    } finally {
      iso.restore();
    }
  });

  it('suggestOnly resolves without touching anything (contract: change nothing)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir, { suggestOnly: true });
      const e = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      const origLog = console.log;
      console.log = () => {};
      try {
        await seen.context(e);
      } finally {
        console.log = origLog;
      }
      assert.deepEqual(e.model, FREE, 'unchanged');
      assert.deepEqual(seen.switches, []);
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.suggestOnly, true);
      assert.equal(st.model, 'f/b');
    } finally {
      iso.restore();
    }
  });

  it('free exhaustion arms a retry without moving the session', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/paid-a',
            free: 'opencode/free-a',
            ranked: [
              { model: 'opencode/free-a', score: 95 },
              { model: 'opencode-go/paid-a', score: 90 },
            ],
          },
        },
      });
      seedRoutedCatalog(iso.dir);
      const seen = await setupV2(iso.dir);

      const e = { sessionID: 's-virt-exhaust', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e);
      assert.deepEqual(seen.switches, [], 'precondition: still virtual');

      const r = {
        sessionID: 's-virt-exhaust',
        agent: 'review',
        model: { ...FREE },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(r);
      assert.deepEqual(r.decision, { retry: true, delay: 0 }, 'forced retry armed');
      assert.deepEqual(r.model, FREE, 'retry event keeps the virtual anchor');
      assert.deepEqual(seen.switches, [], 'switchModel never fired: the session stays virtual');
      assert.equal(isFreeQuotaFresh(CACHE(iso.dir)), true, 'latch registered');
    } finally {
      iso.restore();
    }
  });

  it('a rosetta translation failure arms a retry on the next chain candidate', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/paid-a',
            free: 'opencode/free-a',
            ranked: [
              { model: 'opencode/free-a', score: 95 },
              { model: 'opencode-go/paid-a', score: 90 },
            ],
          },
        },
      });
      seedRoutedCatalog(iso.dir);
      const seen = await setupV2(iso.dir);
      const ROSETTA = { providerID: 'modelselect', id: 'auto-rosetta' };
      const sessionID = 's-rosetta-translate';
      await seen.context({ sessionID, model: { ...ROSETTA }, messages: [], agent: 'review' });

      const r = {
        sessionID,
        agent: 'review',
        model: { ...ROSETTA },
        error: {
          type: 'ProviderInternal',
          message: "modelselect proxy: translation failed (ROSETTA_UNSUPPORTED_FEATURE: rosetta: cannot represent input item(s) [mystery_part] for target 'messages')",
          error: { code: 'modelselect_translation_retry', modelselect_kind: 'invalid-request' },
        },
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(r);
      assert.deepEqual(r.decision, { retry: true, delay: 0 }, 'translation failure is retried, not surfaced');
      assert.deepEqual(r.model, ROSETTA, 'the rosetta session stays on its virtual anchor');
      assert.deepEqual(seen.switches, [], 'rosetta failover never calls switchModel');
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), `status-${sessionID}.json`), 'utf8'));
      assert.equal(st.model, 'opencode-go/paid-a', 'the next chain candidate is the new pick');
    } finally {
      iso.restore();
    }
  });

  it('external concrete switch on a rosetta session restores the anchor before retry', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/paid-a',
            free: 'opencode/free-a',
            ranked: [
              { model: 'opencode/free-a', score: 95 },
              { model: 'opencode-go/paid-a', score: 90 },
            ],
          },
        },
      });
      seedRoutedCatalog(iso.dir);
      const seen = await setupV2(iso.dir);
      const ROSETTA = { providerID: 'modelselect', id: 'auto-rosetta' };
      const sessionID = 's-rosetta-external';
      await seen.context({ sessionID, model: { ...ROSETTA }, messages: [], agent: 'review' });
      assert.deepEqual(seen.switches, [], 'precondition: the session owns its anchor');

      // The host moved the session to a concrete fallback model; the
      // rosetta origin is still the only provenance.
      const r = {
        sessionID,
        agent: 'review',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(r);
      assert.deepEqual(seen.switches, [{ sessionID, model: { ...ROSETTA } }], 'the anchor is restored, never a concrete model');
      assert.deepEqual(r.decision, { retry: true, delay: 0 });
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), `status-${sessionID}.json`), 'utf8'));
      assert.equal(st.model, 'opencode-go/paid-a', 'the retry is re-resolved past the switched ref');
      assert.equal(st.anchor, 'modelselect/auto-rosetta', 'the session stays anchored');
    } finally {
      iso.restore();
    }
  });

  it('a rejecting host gets one concrete switch with fail-soft provenance, then returns next prompt', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/paid-a',
            free: 'opencode/free-a',
            ranked: [
              { model: 'opencode/free-a', score: 95 },
              { model: 'opencode-go/paid-a', score: 90 },
            ],
          },
        },
      });
      seedRoutedCatalog(iso.dir);
      let anchorRestoreRejected = false;
      const seen = await setupV2(iso.dir, {}, {
        // Reject the retry-time anchor restore only; the later prompt-boundary
        // return must still be allowed to prove the provenance works.
        switchModelError: (input) => {
          if (input.model.providerID !== 'modelselect' || anchorRestoreRejected) return false;
          anchorRestoreRejected = true;
          return true;
        },
      });
      const ROSETTA = { providerID: 'modelselect', id: 'auto-rosetta' };
      const sessionID = 's-rosetta-no-restore';
      await seen.context({ sessionID, model: { ...ROSETTA }, messages: [], agent: 'review' });

      const r = {
        sessionID,
        agent: 'review',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(r);
      assert.deepEqual(seen.switches, [
        { sessionID, model: { providerID: 'opencode-go', id: 'paid-a' } },
      ], 'one concrete switch to the next candidate');
      assert.deepEqual(r.decision, { retry: true, delay: 0 });
      const provenance = readAutoOrigin(CACHE(iso.dir), sessionID);
      assert.equal(provenance.concrete, 'opencode-go/paid-a');
      assert.equal(provenance.pendingReturn, true, 'the next prompt can return to the anchor');
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), `status-${sessionID}.json`), 'utf8'));
      assert.equal(st.anchor, null, 'a landed concrete turn is not reported as still anchored');

      // Next prompt on the landed model: the anchor comes back.
      await seen.context({ sessionID, model: { providerID: 'opencode-go', id: 'paid-a' }, messages: [], agent: 'review' });
      const afterReturn = readAutoOrigin(CACHE(iso.dir), sessionID);
      assert.equal(afterReturn.pendingReturn, false, 'the anchor return clears the pending return');
      assert.equal(afterReturn.concrete, null, 'no landed concrete pick remains');
      assert.deepEqual(seen.switches.at(-1), { sessionID, model: { ...ROSETTA } }, 'returned to the virtual anchor');
    } finally {
      iso.restore();
    }
  });

  it('a host that keeps switching back is bounded: restore once, switch once, then surface', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/paid-a',
            free: 'opencode/free-a',
            ranked: [
              { model: 'opencode/free-a', score: 95 },
              { model: 'opencode-go/paid-a', score: 90 },
            ],
          },
        },
      });
      seedRoutedCatalog(iso.dir);
      const seen = await setupV2(iso.dir);
      const ROSETTA = { providerID: 'modelselect', id: 'auto-rosetta' };
      const sessionID = 's-rosetta-pingpong';
      await seen.context({ sessionID, model: { ...ROSETTA }, messages: [], agent: 'review' });
      const external = { providerID: 'opencode', id: 'free-a' };
      const retry = () => ({
        sessionID,
        agent: 'review',
        model: { ...external },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      });

      const r1 = retry();
      await seen.retry(r1);
      assert.deepEqual(r1.decision, { retry: true, delay: 0 });
      // The host ignores the restore and puts the session back on the ref.
      const r2 = retry();
      await seen.retry(r2);
      assert.deepEqual(r2.decision, { retry: true, delay: 0 });
      assert.equal(seen.switches.length, 2, 'restore once, then one concrete switch');
      // Still divergent: nothing left to move, the error surfaces.
      const r3 = retry();
      await seen.retry(r3);
      assert.deepEqual(r3.decision, { retry: false });
      assert.equal(seen.switches.length, 2, 'no third switch');
      assert.doesNotMatch(seen.synthetics.at(-1)?.text || '', /; using /, 'no using clause for an unreconciled pick');
    } finally {
      iso.restore();
    }
  });

  it('announce gate: virtual sessions announce (from turn 2, after context marks them)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'g/a', free: 'f/b' } } });
      const seen = await setupV2(iso.dir);

      // First prompt: session not yet marked virtual (prompt runs before
      // context) -> no announce. Documented first-turn gap.
      const p1 = { sessionID: 's1', prompt: { text: 'review this diff' } };
      await seen.prompt(p1);
      assert.equal(p1.prompt.text, 'review this diff', 'no announce before the context hook marks the session');

      const e = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e);

      // Next prompt: session is marked virtual -> announces, through the
      // synthetic chat message (no model turn), not the prompt text.
      const p2 = { sessionID: 's1', prompt: { text: 'review this diff again' } };
      await seen.prompt(p2);
      assert.equal(p2.prompt.text, 'review this diff again', 'announce never rides the prompt when synthetic works');
      const announce = seen.synthetics.map((s) => s.text || '').join('\n');
      assert.match(announce, /\[modelselect: task=review tier=free/);
      assert.match(announce, /f\/b/);
    } finally {
      iso.restore();
    }
  });
});

describe('virtual protocol api (config endpoints map)', () => {
  it('resolveModel surfaces the endpoint token from the config', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          docs: { go: 'opencode/gc', free: 'opencode/plain-free' },
        },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
        endpoint_paths: { 'opencode/muse-spark-1.3-contributor-free': '/inference/openai/v1' },
      });
      const withEndpoint = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir: CACHE(iso.dir),
      });
      assert.equal(withEndpoint.model, 'opencode/muse-spark-1.3-contributor-free');
      assert.equal(withEndpoint.endpoint, 'responses');
      assert.equal(withEndpoint.endpointPath, '/inference/openai/v1');
      const without = await resolveModel({
        taskType: 'docs',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir: CACHE(iso.dir),
      });
      assert.equal(without.endpoint, null, 'models missing from the map keep the provider default');
    } finally {
      iso.restore();
    }
  });

  it('falls back to the Anthropic protocol and base path for Claude models', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'opencode-go/claude-opus-5', free: 'opencode/free-model' },
        },
      });
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'go' }),
        cacheDir: CACHE(iso.dir),
      });
      assert.equal(picked.endpoint, 'messages');
      assert.equal(picked.endpointPath, '/inference/anthropic/v1');
    } finally {
      iso.restore();
    }
  });

  it('points the virtual entry at the pick protocol before dispatch', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.deepEqual(e1.model, FREE, 'session model untouched');
      assert.ok(seen.catalog.get('modelselect'), 'catalog re-materialized');
      const entry = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.ok(entry, 'virtual entry still registered');
      assert.deepEqual(
        entry.api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        'route resolves to /responses (URL + body + decoder)',
      );
      // The sibling virtual model keeps the provider default.
      assert.equal(seen.catalog.get('modelselect').models.get('auto-go-first').api, undefined);
    } finally {
      iso.restore();
    }
  });

  it('prefers ctx.provider.reload over extra transform registrations', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir, {}, { providerReload: true });
      assert.equal(seen.providerTransforms, 2, 'setup registers registration cb + applier');
      assert.equal(seen.reloads ?? 0, 0, 'no reload during setup');
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.equal(seen.reloads, 1, 'sync re-materialized via reload');
      assert.equal(seen.providerTransforms, 2, 'sync appended no transform cbs');
      const entry = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.deepEqual(
        entry.api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        'reload replay applied the override',
      );
    } finally {
      iso.restore();
    }
  });

  it('clears a stale protocol override when the next pick has none', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.ok(seen.catalog.get('modelselect').models.get('auto-free-first').api, 'turn 1 sets the override');
      // Same task, new config: the pick moves to a model with no endpoint
      // entry (e.g. an unmapped/removed docs row) — the override must go.
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/plain-free' } },
      });
      const e2 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e2);
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.model, 'opencode/plain-free', 're-resolve picks the unmapped model');
      const entry = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.equal(entry.api, undefined, 'provider default restored');
    } finally {
      iso.restore();
    }
  });

  it('two concurrent sessions on one virtual id keep their own wire protocol', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);

      // s1's turn resolves a Responses pick and points the shared catalog
      // entry at it. That hold is released only by s1's own dispatch.
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const entryOf = () => seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.deepEqual(
        entryOf().api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        'precondition: the entry carries s1 Responses',
      );

      // s2 starts its own turn on the SAME anchor, resolving a pick that
      // speaks chat. Its sync must not re-point the entry while s1's route
      // is still being resolved — that is the cross-session interference.
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/plain-free' } },
        endpoints: { 'plain-free': 'chat' },
      });
      let s2Settled = false;
      const s2Turn = seen
        .context({ sessionID: 's2', model: { ...FREE }, messages: [], agent: 'review' })
        .then(() => {
          s2Settled = true;
        });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(s2Settled, false, 's2 waits for s1 to dispatch');
      assert.deepEqual(
        entryOf().api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        's1 dispatches on its own protocol, not on the winner of a write race',
      );

      // s1 dispatches: the request it built carries s1's endpoint + model.
      const h1 = {
        sessionID: 's1',
        model: { ...FREE },
        kind: 'primary',
        request: new Request('https://opencode.ai/inference/openai/v1/responses', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto-free-first', input: [] }),
        }),
      };
      await seen['http.request'](h1);
      assert.equal(h1.request.headers.get('x-modelselect-endpoint'), 'responses');
      assert.equal(JSON.parse(await h1.request.text()).model, 'muse-spark-1.3-contributor-free');

      // Only now may s2 re-point the entry, and its own dispatch follows.
      await s2Turn;
      assert.deepEqual(
        entryOf().api,
        { id: 'plain-free', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        's2 took over after s1 dispatched',
      );
      const h2 = {
        sessionID: 's2',
        model: { ...FREE },
        kind: 'primary',
        request: new Request('https://opencode.ai/inference/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
        }),
      };
      await seen['http.request'](h2);
      assert.equal(h2.request.headers.get('x-modelselect-endpoint'), 'chat');
      assert.equal(JSON.parse(await h2.request.text()).model, 'plain-free');
    } finally {
      iso.restore();
    }
  });

  it('falls back to a known protocol when the cached config predates the endpoints map', async () => {
    const iso = withIsolation(undefined);
    try {
      // No `endpoints` key: a 24h cache written before the upgrade.
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const entry = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.deepEqual(
        entry.api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        'fallback supplies the responses token, no chat-default miss',
      );
    } finally {
      iso.restore();
    }
  });

  it('a protocol mismatch fails soft onto the real pick and retries once without latching (virtual)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.ok(seen.catalog.get('modelselect').models.get('auto-free-first').api, 'precondition: override set');

      // Simulate the race: the dispatch went out on the chat default.
      delete seen.catalog.get('modelselect').models.get('auto-free-first').api;
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.deepEqual(mismatch.decision, { retry: true, delay: 0 }, 'one re-synced retry');
      assert.deepEqual(mismatch.model, FREE, 'retry event keeps the virtual anchor');
      assert.deepEqual(
        seen.catalog.get('modelselect').models.get('auto-free-first').api,
        { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        'catalog api corrected before the retry',
      );
      // The virtual chat driver cannot speak the responses pick, so the
      // session fails soft onto the real pick whose native route works.
      assert.deepEqual(
        seen.switches,
        [{ sessionID: 's1', model: { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' } }],
        'exactly one fail-soft switch onto the real pick',
      );
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.model, 'opencode/muse-spark-1.3-contributor-free', 'status follows the landed pick');
      assert.match(st.source, /protocol-failsoft/, 'status names the fail-soft');
      assert.equal(
        fs.existsSync(path.join(CACHE(iso.dir), 'free-quota.json')),
        false,
        'a routing miss never latches as exhaustion',
      );

      const again = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(again);
      assert.deepEqual(again.decision, { retry: false }, 'one shot: no retry loop');
      assert.equal(seen.switches.length, 1, 'one shot: no second switch');
    } finally {
      iso.restore();
    }
  });

  it('model unavailable after protocol fail-soft advances to the next chain candidate', async () => {
    const iso = withIsolation(undefined);
    try {
      const cache = CACHE(iso.dir);
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode/claude-haiku-5-5',
            free: 'opencode/free-model',
            go_ranked: [
              { model: 'opencode/claude-haiku-5-5', score: 90 },
              { model: 'opencode-go/claude-haiku-5-5', score: 89 },
            ],
          },
        },
      });
      fs.mkdirSync(cache, { recursive: true });
      fs.writeFileSync(
        path.join(cache, 'provider-catalog-cache.json'),
        JSON.stringify({
          fetchedAt: Date.now(),
          catalog: {
            models: [
              { provider: 'opencode', id: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
              { provider: 'opencode', id: 'free-model', blended_cost: 0, context: 200000 },
              { provider: 'opencode-go', id: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
            ],
          },
        }),
      );
      const haiku = { id: 'claude-haiku-5-5', modelID: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' };
      const seen = await setupV2(iso.dir, { tier: 'go', token: 'test-token' }, {
        catalogModels: {
          opencode: [{ ...haiku, providerID: 'opencode' }],
          'opencode-go': [{ ...haiku, providerID: 'opencode-go' }],
        },
      });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      const protocol = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(protocol);
      assert.deepEqual(seen.switches.at(-1), {
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'claude-haiku-5-5' },
      });

      const unavailable = {
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'claude-haiku-5-5' },
        error: new Error('Model unavailable: opencode/claude-haiku-5-5'),
        attempt: 2,
        decision: { retry: false },
      };
      await seen.retry(unavailable);
      assert.deepEqual(unavailable.decision, { retry: true, delay: 0 }, 'next candidate is retried, not surfaced');
      assert.deepEqual(seen.switches.at(-1), {
        sessionID: 's1',
        model: { providerID: 'modelselect', id: 'auto-free-first' },
      }, 'model-unavailable restores the auto anchor before retry');

      const request = new Request('https://example.test/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      const routed = { sessionID: 's1', model: { ...FREE }, request, kind: 'primary' };
      await seen['http.request'](routed);
      assert.equal(routed.request.headers.get('x-modelselect-provider'), 'opencode-go');
      assert.equal(routed.request.headers.get('x-modelselect-model'), 'claude-haiku-5-5');
      assert.equal(JSON.parse(await routed.request.clone().text()).model, 'claude-haiku-5-5');
    } finally {
      iso.restore();
    }
  });

  it('a failed fail-soft session returns to its auto anchor on the next turn', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.equal(seen.switches.length, 1, 'precondition: fail-soft landed on the real pick');

      const next = { sessionID: 's1', model: { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' }, messages: [], agent: 'review' };
      await seen.context(next);
      assert.deepEqual(next.model, { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' }, 'the hook does not mutate the event model');
      assert.deepEqual(seen.switches, [
        { sessionID: 's1', model: { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' } },
        { sessionID: 's1', model: { providerID: 'modelselect', id: 'auto-free-first' } },
      ], 'the next turn switches back to the originating auto anchor');
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.match(st.source, /\+auto-return/, 'status names the return as well as the pick');
      const provenance = readAutoOrigin(CACHE(iso.dir), 's1');
      assert.equal(provenance.origin, 'auto-free-first', 'a fresh virtual episode records the anchor');
      assert.equal(provenance.concrete, null, 'the failed concrete ref is cleared');
      assert.equal(provenance.pendingReturn, false, 'the return is no longer pending');
    } finally {
      iso.restore();
    }
  });

  it('a failed fail-soft turn keeps its provenance until a real return or takeover', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      await seen.retry({
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      });
      assert.equal(seen.switches.length, 1, 'precondition: fail-soft landed on the real pick');
      const concrete = { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' };

      // The landed turn then fails (quota/5xx). Failover could not restore
      // the anchor during that turn, so the provenance is what lets a LATER
      // turn return to modelselect/auto-free-first.
      await seen['http.response']({
        sessionID: 's1',
        kind: 'primary',
        model: { ...concrete },
        response: new Response('', { status: 500 }),
      });
      const failed = readAutoOrigin(CACHE(iso.dir), 's1');
      assert.equal(failed?.failed, true, 'precondition: the landed turn is recorded as failed');
      assert.equal(failed?.pendingReturn, true, 'precondition: the return is still pending');

      const next = { sessionID: 's1', model: { ...concrete }, messages: [], agent: 'review' };
      await seen.context(next);
      assert.equal(seen.switches.length, 1, 'a failed turn is not restored at the prompt boundary');
      const provenance = readAutoOrigin(CACHE(iso.dir), 's1');
      assert.ok(provenance, 'provenance survives a failed fail-soft turn');
      assert.equal(provenance.origin, 'auto-free-first', 'the anchor is still known');
      assert.equal(provenance.concrete, 'opencode/muse-spark-1.3-contributor-free', 'the landed pick is still known');
      assert.equal(provenance.failed, true, 'the failure is still recorded');
      assert.equal(provenance.pendingReturn, true, 'the return is still pending');

      // A genuine takeover is what finally forgets the episode.
      await seen.context({ sessionID: 's1', model: { providerID: 'opencode-go', id: 'x' }, messages: [], agent: 'review' });
      assert.equal(seen.switches.length, 1, 'takeover never switches');
      assert.equal(readAutoOrigin(CACHE(iso.dir), 's1'), null, 'a takeover forgets the provenance');
    } finally {
      iso.restore();
    }
  });

  it('a manual model choice after a fail-soft is respected', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      await seen.retry({
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      });
      assert.equal(seen.switches.length, 1, 'precondition: fail-soft landed');

      await seen.context({ sessionID: 's1', model: { providerID: 'opencode-go', id: 'x' }, messages: [], agent: 'review' });
      assert.equal(seen.switches.length, 1, 'a manual pick never triggers an auto return');
      assert.equal(readAutoOrigin(CACHE(iso.dir), 's1'), null, 'auto provenance is forgotten on takeover');
    } finally {
      iso.restore();
    }
  });

  it('a nested send-time protocol error fails soft the same way (ses_ee8036 shape)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: {
          type: 'error',
          error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.deepEqual(mismatch.decision, { retry: true, delay: 0 }, 'nested shape still retries');
      assert.deepEqual(
        seen.switches,
        [{ sessionID: 's1', model: { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' } }],
        'nested shape still fails soft onto the real pick',
      );
      assert.equal(
        fs.existsSync(path.join(CACHE(iso.dir), 'free-quota.json')),
        false,
        'a routing miss never latches as exhaustion',
      );
    } finally {
      iso.restore();
    }
  });

  it('a stale protocol arm expires so the next independent mismatch retries again', async () => {
    const iso = withIsolation(undefined);
    const realNow = Date.now;
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const first = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(first);
      assert.deepEqual(first.decision, { retry: true, delay: 0 }, 'first mismatch retries');
      assert.equal(seen.switches.length, 1);
      // The retried turn succeeded long ago: the arm must not swallow the
      // next independent mismatch forever.
      Date.now = () => realNow() + v2.PROTOCOL_RETRY_TTL_MS + 1000;
      const later = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(later);
      assert.deepEqual(later.decision, { retry: true, delay: 0 }, 'stale arm expires: fresh retry');
      assert.equal(seen.switches.length, 2, 'stale arm expires: fresh fail-soft switch');
    } finally {
      Date.now = realNow;
      iso.restore();
    }
  });

  it('the prompt hook pre-syncs the virtual protocol ahead of the context hook', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const api = { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' };
      assert.deepEqual(seen.catalog.get('modelselect').models.get('auto-free-first').api, api, 'precondition: override set');
      // Simulate the first-turn race: the dispatch went out before the
      // re-point landed. The next prompt pre-syncs it back without waiting
      // for another context turn.
      delete seen.catalog.get('modelselect').models.get('auto-free-first').api;
      const p2 = { sessionID: 's1', prompt: { text: 'review this diff again' } };
      await seen.prompt(p2);
      assert.deepEqual(
        seen.catalog.get('modelselect').models.get('auto-free-first').api,
        api,
        'prompt pre-sync restored the protocol override',
      );
      assert.deepEqual(seen.switches, [], 'pre-sync never moves the session');
    } finally {
      iso.restore();
    }
  });

  it('a protocol mismatch still retries when the fail-soft switch throws (virtual)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir, {}, { switchModelError: true });
      // Host without switchModel: the plain re-synced retry below still fires.
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.deepEqual(mismatch.decision, { retry: true, delay: 0 }, 'fallback retry still armed');
    } finally {
      iso.restore();
    }
  });

  it('a protocol mismatch in suggestOnly never switches nor retries', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir, { suggestOnly: true });
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      const origLog = console.log;
      console.log = () => {};
      try {
        await seen.context(e1);
      } finally {
        console.log = origLog;
      }
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.deepEqual(mismatch.decision, { retry: false }, 'trial mode never retries');
      assert.deepEqual(seen.switches, [], 'trial mode never switches');
    } finally {
      iso.restore();
    }
  });

  it('a protocol mismatch on a non-virtual session never retries', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const r = {
        sessionID: 's9',
        model: { providerID: 'opencode', id: 'x' },
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(r);
      assert.deepEqual(r.decision, { retry: false }, "hands-off sessions keep the host's decision");
    } finally {
      iso.restore();
    }
  });

  it('a bare HTTP 404 with model context retries once like a protocol mismatch (ses_e96f0168 shape)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': { review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' } },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
      });
      const seen = await setupV2(iso.dir);
      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const mismatch = {
        sessionID: 's1',
        model: { ...FREE },
        error: { type: 'InvalidRequest', message: 'Provider request failed with HTTP 404' },
        attempt: 1,
        decision: { retry: false },
      };
      await seen.retry(mismatch);
      assert.deepEqual(mismatch.decision, { retry: true, delay: 0 }, 'wrong-route 404 retries once');
      assert.deepEqual(
        seen.switches,
        [{ sessionID: 's1', model: { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' } }],
        'wrong-route 404 fails soft onto the real pick',
      );
    } finally {
      iso.restore();
    }
  });
});

describe('route refinement (unroutable endpoints + media)', () => {
  const RANKED = {
    'task-types': {
      review: {
        go: 'opencode-go/omen-alpha',
        free: 'opencode/deepseek-v4.1-flash-free',
        go_ranked: [
          { model: 'opencode-go/omen-alpha', score: 96.0, blended_cost: null },
          { model: 'opencode-go/gemini-4-argon-contributor', score: 95.1, blended_cost: 8.0 },
          { model: 'opencode-go/grok-4.6', score: 91.2, blended_cost: 3.0 },
          { model: 'opencode-go/longcat-2.0', score: 89.0, blended_cost: 0.525 },
        ],
        free_ranked: [{ model: 'opencode/deepseek-v4.1-flash-free', score: 86.7, blended_cost: 0.0 }],
      },
    },
    endpoints: {
      'grok-4.6': 'responses',
      'longcat-2.0': 'chat',
      'deepseek-v4.1-flash-free': 'chat',
      'gemini-4-argon-contributor': 'google',
    },
    endpoint_paths: { 'opencode-go/gemini-4-argon-contributor': '/inference/google' },
  };

  it('skips an endpoint-unknown top pick for the next routable ranked model', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'go' }),
        cacheDir: CACHE(iso.dir),
      });
      assert.equal(picked.model, 'opencode-go/gemini-4-argon-contributor', 'omen (no endpoint) refined to gemini');
      assert.equal(picked.endpoint, 'google');
      assert.match(picked.source, /routed/);
    } finally {
      iso.restore();
    }
  });

  it('keeps the top pick when it is routable and no media is requested', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir: CACHE(iso.dir),
      });
      assert.equal(picked.model, 'opencode/deepseek-v4.1-flash-free');
      assert.deepEqual(picked.media, []);
    } finally {
      iso.restore();
    }
  });

  it('steers a pdf request away from a text-only pick to a pdf-capable ranked model', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      const caps = (ref) =>
        String(ref).includes('grok-4.6') ? ['text', 'image', 'pdf'] : ['text'];
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'go' }),
        cacheDir: CACHE(iso.dir),
        media: ['pdf'],
        capabilitiesFor: caps,
      });
      assert.equal(picked.model, 'opencode-go/grok-4.6', 'omen skipped (endpoint), gemini skipped (text-only)');
      assert.deepEqual(picked.media, ['pdf']);
    } finally {
      iso.restore();
    }
  });

  it('keeps an unknown-capability pick (fail-open) when no ranked model is known-capable', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'go' }),
        cacheDir: CACHE(iso.dir),
        media: ['video'],
        capabilitiesFor: () => null,
      });
      assert.equal(picked.model, 'opencode-go/gemini-4-argon-contributor', 'endpoint refinement only; unknown caps kept');
    } finally {
      iso.restore();
    }
  });

  it('detects media from file names and message parts', async () => {
    const { detectMediaFromFiles, detectMediaFromParts, collectMedia } = require('../src/shared/select');
    assert.deepEqual(detectMediaFromFiles(['shot.png', 'doc.pdf', 'note.txt']), ['image', 'pdf']);
    assert.deepEqual(detectMediaFromFiles(['clip.mp4', 'voice.ogg']), ['video', 'audio']);
    assert.deepEqual(detectMediaFromParts([{ type: 'text', text: 'hi' }]), []);
    assert.deepEqual(detectMediaFromParts([{ type: 'image' }, { type: 'file', name: 'a.pdf' }]), [
      'image',
      'pdf',
    ]);
    assert.deepEqual(collectMedia({ files: ['a.png'], parts: [{ type: 'file', mime: 'audio/mpeg' }] }), [
      'image',
      'audio',
    ]);
  });

  it('a gemini pick routes as chat through the proxy', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      // Engine-only allowlist: this case checks endpoint refinement on
      // engine picks; the default now includes external console providers.
      const seen = await setupV2(iso.dir, { tier: 'auto', token: 'probe-google-1', usageUrl: 'http://127.0.0.1:1/', availableProviders: ['opencode', 'opencode-go'] });
      // Production-shaped upstream base so the Google root is derivable.
      seen.catalog.get('opencode-go').provider.settings.baseURL = 'https://opencode.ai/inference/go/openai/v1';
      const e1 = {
        sessionID: 's1',
        model: { providerID: 'modelselect', id: 'auto-go-first' },
        messages: [{ role: 'user', parts: [{ type: 'file', name: 'report.pdf' }] }],
        agent: 'review',
      };
      await seen.context(e1);
      const st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.model, 'opencode/gemini-4-argon', 'omen refined to gemini');
      assert.deepEqual(st.media, ['pdf']);
      const entry = seen.catalog.get('modelselect').models.get('auto-go-first');
      assert.deepEqual(
        entry.api,
        { id: 'gemini-4-argon', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        'chat driver package with the bare pick id',
      );
      assert.equal(
        entry.settings,
        undefined,
        'no native Google root on a chat pick',
      );
      // Unknown live capabilities keep the broad static default (fail-open).
      assert.deepEqual(entry.capabilities, { tools: true, input: ['text', 'image', 'pdf'], output: ['text'] });
    } finally {
      iso.restore();
    }
  });

  it('a chat pick sets no native Google root', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      const seen = await setupV2(iso.dir, { tier: 'auto', token: 'probe-google-2', usageUrl: 'http://127.0.0.1:1/' });
      seen.catalog.get('opencode-go').provider.settings.baseURL = 'https://opencode.ai/inference/go/openai/v1';
      const e1 = {
        sessionID: 's1',
        model: { providerID: 'modelselect', id: 'auto-go-first' },
        messages: [],
        agent: 'review',
      };
      await seen.context(e1);
      const entry = () => seen.catalog.get('modelselect').models.get('auto-go-first');
      assert.equal(entry().settings, undefined, 'no native Google root on a chat pick');
      // Same session, free-side pick next: the stale root must go.
      seedCache(iso.dir, {
        'task-types': {
          review: {
            go: 'opencode-go/grok-4.6',
            free: 'opencode/longcat-free',
            go_ranked: [{ model: 'opencode-go/grok-4.6', score: 91.2, blended_cost: 3.0 }],
            free_ranked: [{ model: 'opencode/longcat-free', score: 70.0, blended_cost: 0.0 }],
          },
        },
        endpoints: { 'grok-4.6': 'responses', 'longcat-free': 'chat' },
      });
      const e2 = {
        sessionID: 's1',
        model: { providerID: 'modelselect', id: 'auto-free-first' },
        messages: [],
        agent: 'review',
      };
      await seen.context(e2);
      const free = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.equal(free.settings, undefined, 'no stale Google root on the next pick');
      assert.deepEqual(
        free.api,
        { id: 'longcat-free', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        'chat pick back on the proxy route',
      );
    } finally {
      iso.restore();
    }
  });

  it('ignores a host provider-id package on the live pick (uses the AI SDK map)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, RANKED);
      // Production shape: the live catalog carries the host provider id,
      // not an AI SDK package, on the Gemini entry.
      const seen = await setupV2(
        iso.dir,
        { tier: 'auto', token: 'probe-google-3', usageUrl: 'http://127.0.0.1:1/' },
        {
          catalogModels: {
            'opencode-go': [
              { id: 'gemini-4-argon-contributor', providerID: 'opencode-go', package: '@opencode/ai/providers/google' },
            ],
          },
        },
      );
      seen.catalog.get('opencode-go').provider.settings.baseURL = 'https://opencode.ai/inference/go/openai/v1';
      const e1 = {
        sessionID: 's1',
        model: { providerID: 'modelselect', id: 'auto-go-first' },
        messages: [],
        agent: 'review',
      };
      await seen.context(e1);
      const entry = seen.catalog.get('modelselect').models.get('auto-go-first');
      assert.deepEqual(
        entry.api,
        { id: 'gemini-4-argon', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        'chat pick routes through the proxy',
      );
      assert.equal(
        entry.settings,
        undefined,
        'no native Google root on a chat pick',
      );
    } finally {
      iso.restore();
    }
  });
});

describe('virtual routing headers', () => {
  const URL = 'https://opencode.ai/inference/openai/v1/chat/completions';
  const SAME = {
    'task-types': {
      review: { go: 'opencode/gc', free: 'opencode/fc' },
      generic: { go: 'opencode/gc', free: 'opencode/fc' },
    },
  };

  function httpEvent(sessionID, providerID, id, bodyModel, kind = 'primary') {
    return {
      sessionID,
      model: { providerID, id },
      kind,
      request: new Request(URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: bodyModel, messages: [] }),
      }),
    };
  }

  async function bodyOf(event) {
    return JSON.parse(await event.request.text());
  }

  function headersOf(event) {
    return {
      provider: event.request.headers.get('x-modelselect-provider'),
      model: event.request.headers.get('x-modelselect-model'),
    };
  }

  it('stamps routing headers + body for a virtual session (no persistence)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);

      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      await seen['http.request'](h);
      assert.equal((await bodyOf(h)).model, 'fc', 'the wire carries the pick');
      assert.deepEqual(headersOf(h), { provider: 'opencode', model: 'fc' }, 'proxy routing headers stamped');
      assert.deepEqual(seen.switches, [], 'the session stays virtual');
    } finally {
      iso.restore();
    }
  });

  it('routes cross-provider picks through the same proxy (no hop, no persist)', async () => {
    const iso = withIsolation(undefined);
    try {
      // The pick lives on opencode-go while the session sits on the
      // single modelselect anchor: headers carry it, the session never
      // moves. This is the case the dual anchors existed for.
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode-go/a', free: 'opencode-go/b' } } });
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);

      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      await seen['http.request'](h);
      assert.deepEqual(headersOf(h), { provider: 'opencode-go', model: 'b' });
      assert.equal((await bodyOf(h)).model, 'b');
      assert.deepEqual(seen.switches, [], 'no anchor hop, no persist-real fallback');

      // Next turn still starts virtual and re-routes.
      const e2 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e2);
      assert.deepEqual(e2.model, FREE);
    } finally {
      iso.restore();
    }
  });

  it('stamps the catalog endpoint path for Claude Messages picks', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'opencode-go/claude-haiku-5-5', free: 'opencode/free-model' },
        },
        endpoints: { 'claude-haiku-5-5': 'messages' },
        endpoint_paths: { 'opencode-go/claude-haiku-5-5': '/inference/anthropic/v1' },
      });
      const seen = await setupV2(iso.dir, { tier: 'go' });
      await seen.context({ sessionID: 'claude', model: { ...GO }, messages: [], agent: 'review' });
      const entry = seen.catalog.get('modelselect').models.get('auto-go-first');
      assert.deepEqual(entry.api, {
        id: 'claude-haiku-5-5',
        type: 'aisdk',
        package: '@ai-sdk/anthropic',
      });

      const h = httpEvent('claude', 'modelselect', 'auto-go-first', 'auto-go-first');
      await seen['http.request'](h);
      assert.equal(h.request.headers.get('x-modelselect-endpoint-path'), '/inference/anthropic/v1');
      assert.equal((await bodyOf(h)).model, 'claude-haiku-5-5');
    } finally {
      iso.restore();
    }
  });

  it('stamps the declared wire protocol for a custom-route partner on auto-rosetta', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'freemodel/gpt-6-astra', free: 'opencode/free-model' },
        },
        endpoints: { 'freemodel/gpt-6-astra': 'custom' },
        protocol: { 'freemodel/gpt-6-astra': 'chat' },
        endpoint_paths: { 'freemodel/gpt-6-astra': '/inference/custom/conn_partner' },
      });
      const seen = await setupV2(iso.dir, { tier: 'go' });
      await seen.context({ sessionID: 'partner', model: { providerID: 'modelselect', id: 'auto-rosetta' }, messages: [], agent: 'review' });
      const h = httpEvent('partner', 'modelselect', 'auto-rosetta', 'auto-rosetta');
      await seen['http.request'](h);
      assert.equal(h.request.headers.get('x-modelselect-endpoint'), 'custom');
      assert.equal(h.request.headers.get('x-modelselect-endpoint-path'), '/inference/custom/conn_partner');
      assert.equal(h.request.headers.get('x-modelselect-protocol'), 'chat');
      assert.equal((await bodyOf(h)).model, 'gpt-6-astra');
    } finally {
      iso.restore();
    }
  });

  it('resolves on the spot when no primary turn has run yet (title-first)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir);

      const h = httpEvent('s9', 'modelselect', 'auto-free-first', 'auto-free-first', 'title');
      await seen['http.request'](h);
      assert.equal((await bodyOf(h)).model, 'fc', 'title carries a live pick, never the raw ref');
      assert.deepEqual(headersOf(h), { provider: 'opencode', model: 'fc' });
      assert.deepEqual(seen.switches, []);
    } finally {
      iso.restore();
    }
  });

  it('re-resolves under a fresh exhaustion latch (armed retries stay live)', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir, { token: 'probe-latch-1' });

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      assert.deepEqual(seen.switches, [], 'precondition: still virtual');

      markFreeQuota(CACHE(iso.dir), { model: 'opencode/fc', detail: 'http 402' });
      assert.equal(isFreeQuotaFresh(CACHE(iso.dir)), true, 'precondition: latch fresh');

      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      await seen['http.request'](h);
      assert.equal((await bodyOf(h)).model, 'gc', 'stale free pick refreshed to go');
      assert.deepEqual(headersOf(h), { provider: 'opencode', model: 'gc' });
      assert.deepEqual(seen.switches, [], 'still virtual');
    } finally {
      iso.restore();
    }
  });

  it('leaves non-virtual sessions and foreign bodies alone, never throws', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir);

      const other = httpEvent('s2', 'opencode', 'x', 'x');
      await seen['http.request'](other);
      assert.equal((await bodyOf(other)).model, 'x');
      assert.equal(other.request.headers.get('x-modelselect-provider'), null);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const foreign = httpEvent('s1', 'modelselect', 'auto-free-first', 'zzz');
      await seen['http.request'](foreign);
      assert.equal((await bodyOf(foreign)).model, 'zzz', 'only the virtual id is rewritten');
      assert.deepEqual(headersOf(foreign), { provider: 'opencode', model: 'fc' }, 'headers still carry the live pick');

      const noReq = { sessionID: 's1', model: { ...FREE }, kind: 'primary' };
      await seen['http.request'](noReq);
      const garbage = {
        sessionID: 's1',
        model: { ...FREE },
        kind: 'primary',
        request: new Request(URL, { method: 'POST', body: 'not json{' }),
      };
      await seen['http.request'](garbage);
      assert.deepEqual(seen.switches, []);
    } finally {
      iso.restore();
    }
  });

  it('returns a hook-provided response without routing or persisting a pick', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir);

      const e1 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e1);
      const before = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));

      const response = new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-hook': 'yes' },
      });
      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      h.response = response;
      await seen['http.request'](h);

      assert.equal(h.response, response, 'the hook response is passed through unchanged');
      assert.equal(h.response.status, 200);
      assert.equal(await h.response.clone().text(), '{"ok":true}');
      assert.equal(h.request.headers.get('x-modelselect-provider'), null, 'no proxy stamp on an answered request');
      assert.equal(h.request.headers.get('x-modelselect-model'), null);
      assert.equal((await bodyOf(h)).model, 'auto-free-first', 'the request body is untouched');
      assert.deepEqual(seen.switches, [], 'the anchor never moves');

      const after = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(after.model, before.model, 'interception is not persisted as a pick');
      assert.match(after.source, /\+intercept$/, 'status records the interception');
      assert.equal(after.updatedAt >= before.updatedAt, true);

      // Next turn still resolves through the same virtual anchor.
      const e2 = { sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' };
      await seen.context(e2);
      const next = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      await seen['http.request'](next);
      assert.deepEqual(headersOf(next), { provider: 'opencode', model: 'fc' });
      assert.deepEqual(seen.switches, [], 'the next turn stays virtual');
    } finally {
      iso.restore();
    }
  });

  it('dedupes interception status writes within a turn', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      const first = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      first.response = new Response('first', { status: 200 });
      await seen['http.request'](first);
      const firstStatus = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));

      await new Promise((resolve) => setTimeout(resolve, 10));
      const second = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      second.response = new Response('second', { status: 200 });
      await seen['http.request'](second);
      const secondStatus = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));

      assert.equal(secondStatus.updatedAt, firstStatus.updatedAt, 'the repeated attempt does not rewrite status');
      assert.match(secondStatus.source, /\+intercept$/, 'no duplicate suffix');
      assert.doesNotMatch(secondStatus.source, /\+intercept\+intercept/);
    } finally {
      iso.restore();
    }
  });

  it('answers without logging response bodies or credentials', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir, { verbose: true });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      h.response = new Response('SECRET BODY WITH super-secret-token', {
        status: 200,
        headers: { authorization: 'Bearer super-secret-token' },
      });
      const logs = [];
      const original = console.log;
      console.log = (...args) => logs.push(args.map(String).join(' '));
      try {
        await seen['http.request'](h);
      } finally {
        console.log = original;
      }
      const joined = logs.join('\n');
      assert.ok(logs.some((line) => line.includes('hook response intercept')), 'logs the classification');
      assert.ok(!joined.includes('SECRET BODY'), 'never logs the response body');
      assert.ok(!joined.includes('super-secret-token'), 'never logs credentials');
    } finally {
      iso.restore();
    }
  });

  it('reports an unusable response without starting routing or transport', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir, { verbose: true });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      h.response = { not: 'a Response' };
      const logs = [];
      const original = console.log;
      console.log = (...args) => logs.push(args.map(String).join(' '));
      try {
        await seen['http.request'](h);
      } finally {
        console.log = original;
      }
      assert.deepEqual(h.response, { not: 'a Response' }, 'the unusable response is left alone');
      assert.equal(h.request.headers.get('x-modelselect-provider'), null, 'no normal routing');
      assert.ok(logs.some((line) => line.includes('hook response intercept-error')));
    } finally {
      iso.restore();
    }
  });

  it('leaves normal routing untouched below the 2.4.4 floor', async () => {
    const iso = withIsolation(undefined);
    try {
      seedCache(iso.dir, SAME);
      const seen = await setupV2(iso.dir, {}, { appVersion: '2.4.3' });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });

      const h = httpEvent('s1', 'modelselect', 'auto-free-first', 'auto-free-first');
      h.response = new Response('legacy-host', { status: 200 });
      await seen['http.request'](h);

      assert.deepEqual(headersOf(h), { provider: 'opencode', model: 'fc' }, 'the proxy route still runs');
      assert.equal((await bodyOf(h)).model, 'fc', 'the pick is still stamped into the body');
      assert.equal(h.response.status, 200, 'the response field is not touched');
      const status = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.doesNotMatch(status.source, /\+intercept/, 'no interception recorded below the floor');
    } finally {
      iso.restore();
    }
  });
});

describe('lifecycle cleanup + mutex (P7/P8)', () => {
  const CHAIN = {
    'task-types': {
      review: {
        go: 'opencode-go/m0',
        free: 'opencode-go/m0',
        ranked: [
          { model: 'opencode-go/m0', score: 100, blended_cost: 0.5 },
          { model: 'opencode-go/m1', score: 90, blended_cost: 0.5 },
          { model: 'opencode-go/m2', score: 80, blended_cost: 0.5 },
        ],
        go_ranked: [
          { model: 'opencode-go/m0', score: 100, blended_cost: 0.5 },
          { model: 'opencode-go/m1', score: 90, blended_cost: 0.5 },
          { model: 'opencode-go/m2', score: 80, blended_cost: 0.5 },
        ],
      },
    },
  };

  function seedChainCatalog(dir) {
    fs.mkdirSync(CACHE(dir), { recursive: true });
    fs.writeFileSync(
      path.join(CACHE(dir), 'provider-catalog-cache.json'),
      JSON.stringify({
        fetchedAt: Date.now(),
        catalog: {
          providers: { 'opencode-go': {}, opencode: {} },
          models: ['m0', 'm1', 'm2'].map((id) => ({ provider: 'opencode-go', id, canonical: id, blended_cost: 0.5, context: 200000 })),
        },
      }),
    );
  }

  async function failRef(seen, id) {
    await seen['http.response']({
      kind: 'primary',
      sessionID: 's1',
      model: { providerID: 'opencode-go', id },
      response: new Response('', { status: 402 }),
    });
    const retryEvent = { sessionID: 's1', model: { providerID: 'opencode-go', id }, decision: { retry: false } };
    await seen.retry(retryEvent);
    return retryEvent;
  }

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  it('(a) a stale failover arm is dropped, not consumed (FREE_RETRY_TTL_MS)', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, CHAIN);
      seedChainCatalog(iso.dir);
      seen = await setupV2(iso.dir, { tier: 'go', taskType: 'review', freeRetryTtlMs: 5 });
      await seen['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'm0' },
        response: new Response('', { status: 402 }),
      });
      await delay(25); // arm is now older than the 5ms TTL
      const ev = { sessionID: 's1', model: { providerID: 'opencode-go', id: 'm0' }, decision: { retry: false } };
      await seen.retry(ev);
      assert.deepEqual(ev.decision, { retry: false }, 'stale arm does not force a retry');
      assert.deepEqual(seen.switches, [], 'stale arm does not move the session');
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(a) MAX_FAILOVER_ATTEMPTS cap stops the episode with a degraded report', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, CHAIN);
      seedChainCatalog(iso.dir);
      seen = await setupV2(iso.dir, { tier: 'go', taskType: 'review', maxFailoverAttempts: 1 });
      const first = await failRef(seen, 'm0');
      assert.deepEqual(first.decision, { retry: true, delay: 0 }, 'first failure retries');
      assert.equal(seen.switches.length, 1, 'first failure switches to m1');
      assert.equal(seen.switches[0].model.id, 'm1');

      const second = await failRef(seen, 'm1');
      assert.deepEqual(second.decision, { retry: false }, 'cap leaves the decision untouched');
      assert.equal(seen.switches.length, 1, 'cap stops the walk: no switch to m2');
      const report = seen.synthetics.map((s) => s.text || '').join('\n');
      assert.match(report, /degraded exhaustion \(attempted 1, remaining \d+\)/, 'degraded exhaustion report on cap');
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(b) a second setup instance does not inherit triedRefs', async () => {
    const iso = withIsolation(undefined);
    let first;
    let second;
    try {
      seedCache(iso.dir, CHAIN);
      seedChainCatalog(iso.dir);
      first = await setupV2(iso.dir, { tier: 'go', taskType: 'review' });
      // Mark m0 tried in instance 1 only (arm without consuming).
      await first['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'm0' },
        response: new Response('', { status: 402 }),
      });
      await first.cleanup();
      first = null;
      // Drop the persisted halves (ledger + latch) so only a leaked
      // module-global in-memory map could still exclude m0.
      for (const name of ['failed-refs.json', 'free-quota.json']) {
        fs.rmSync(path.join(CACHE(iso.dir), name), { force: true });
      }
      second = await setupV2(iso.dir, { tier: 'go', taskType: 'review' });
      // Fail m1 in instance 2: the re-resolve must offer m0 again (not
      // skip it as instance 1's in-memory tried history would).
      const ev = await failRef(second, 'm1');
      assert.deepEqual(ev.decision, { retry: true, delay: 0 });
      assert.equal(second.switches.length, 1);
      assert.equal(second.switches[0].model.id, 'm0', 'fresh instance re-picks m0');
    } finally {
      await first?.cleanup?.().catch(() => {});
      await second?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(c) a session deleted event evicts session state (prompt no longer announces)', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/gc', free: 'opencode/fc' } } });
      seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.equal(typeof seen.deleted, 'function', 'deleted lifecycle hook registered');
      await seen.deleted({ sessionID: 's1' });
      const before = seen.synthetics.length;
      await seen.prompt({ sessionID: 's1', prompt: { text: 'review this diff after delete' } });
      assert.equal(seen.synthetics.length, before, 'evicted session is no longer marked virtual: no announce');
      // A fresh context turn re-marks the session and routing resumes.
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      await seen.prompt({ sessionID: 's1', prompt: { text: 'review this diff again' } });
      assert.ok(seen.synthetics.length > before, 're-marked session announces again');
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(d) cleanup restores switchModel, disposes hooks/transforms, and blocks post-await sync', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          docs: { go: 'opencode/gc', free: 'opencode/plain-free' },
        },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses', 'plain-free': 'chat' },
      });
      seen = await setupV2(
        iso.dir,
        { tier: 'free', taskType: 'auto', verbose: true, agentTaskMap: { review: 'review', docs: 'docs' }, virtualDispatchPollMs: 5 },
      );
      assert.notEqual(seen.ctx.session.switchModel, seen.originalSwitchModel, 'verbose patch applied at setup');
      const patched = seen.ctx.session.switchModel;

      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const entry = seen.catalog.get('modelselect').models.get('auto-free-first');
      assert.equal(entry.api.id, 'muse-spark-1.3-contributor-free', 'precondition: s1 responses protocol applied');

      // s2 blocks on the dispatch mutex; cleanup wakes it as disposed.
      let s2settled = false;
      const s2 = seen.context({ sessionID: 's2', model: { ...FREE }, messages: [], agent: 'docs' })
        .then(() => { s2settled = true; });
      await delay(60);
      assert.equal(s2settled, false, 'precondition: s2 waits on the mutex');
      await seen.cleanup();
      await Promise.race([s2, delay(500)]);
      assert.equal(s2settled, true, 'disposed waiter settles instead of hanging');
      assert.equal(entry.api.id, 'muse-spark-1.3-contributor-free', 'woken waiter did not sync its protocol on the dead instance');
      assert.equal(seen.ctx.session.switchModel, seen.originalSwitchModel, 'cleanup restored the original switchModel');
      assert.notEqual(seen.ctx.session.switchModel, patched);
      for (const name of ['prompt', 'context', 'http.request', 'http.response', 'retry', 'deleted']) {
        assert.ok(seen.disposedHooks.includes(name), `cleanup disposed the ${name} hook`);
      }
      assert.ok(seen.disposedTransforms >= 2, 'cleanup disposed provider transform registrations');
      seen = null;
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(e) mutex: only the queue head takes; a non-head cannot steal a live/stale lock', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, {
        'task-types': {
          review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          docs: { go: 'opencode/gc', free: 'opencode/plain-free' },
          plan: { go: 'opencode/gc', free: 'opencode/other-free' },
        },
        endpoints: { 'muse-spark-1.3-contributor-free': 'responses', 'plain-free': 'chat', 'other-free': 'chat' },
      });
      seen = await setupV2(iso.dir, {
        tier: 'free',
        taskType: 'auto',
        agentTaskMap: { review: 'review', docs: 'docs', other: 'plan' },
        virtualDispatchTtlMs: 250,
        virtualDispatchPollMs: 5,
      });
      const entry = () => seen.catalog.get('modelselect').models.get('auto-free-first');
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      assert.equal(entry().api.id, 'muse-spark-1.3-contributor-free');

      let s2settled = false;
      let s3settled = false;
      const s2 = seen.context({ sessionID: 's2', model: { ...FREE }, messages: [], agent: 'docs' })
        .then(() => { s2settled = true; });
      await delay(50); // s2 enqueues (head) before s3 is launched
      const s3 = seen.context({ sessionID: 's3', model: { ...FREE }, messages: [], agent: 'other' })
        .then(() => { s3settled = true; });
      await delay(50);
      assert.equal(s2settled, false, 'live holder is never stolen from');
      assert.equal(s3settled, false, 'non-head waits behind the head');
      await delay(280); // s1 hold now stale (>250ms): head may steal, non-head may not
      assert.equal(s2settled, true, 'queue head takes the stale lock');
      assert.equal(s3settled, false, 'non-head never steals ahead of the head');
      assert.equal(entry().api.id, 'plain-free', 'head applied its own protocol');

      // s2 dispatch hands the lock to s3 (head), never back to a poller.
      const h2 = {
        sessionID: 's2',
        model: { ...FREE },
        kind: 'primary',
        request: new Request('https://example.test/v1/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
        }),
      };
      await seen['http.request'](h2);
      await Promise.race([s3, delay(500)]);
      assert.equal(s3settled, true, 'release hands off to the next head');
      assert.equal(entry().api.id, 'other-free');
      await s2;
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('(f) a header stamp failure fails closed instead of silently misrouting', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/gc', free: 'opencode/fc' } } });
      seen = await setupV2(iso.dir);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      const ev = {
        sessionID: 's1',
        model: { ...FREE },
        kind: 'primary',
        request: {
          headers: {
            set() { throw new Error('frozen headers'); },
            delete() {},
            get() { return null; },
          },
          clone: () => ({ text: async () => '{"model":"auto-free-first"}' }),
        },
      };
      await assert.rejects(seen['http.request'](ev), /routing stamp failed \(headers\)/, 'explicit local error, no silent return');
      assert.equal(ev.response.status, 502, 'local error response recorded');
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });

  it('catalog reload picks up a rotated catalog cache (TTL 0)', async () => {
    const iso = withIsolation(undefined);
    let seen;
    try {
      seedCache(iso.dir, { 'task-types': { review: { go: 'opencode/gc', free: 'opencode/fc' } } });
      const writeCatalog = (context) => {
        fs.mkdirSync(CACHE(iso.dir), { recursive: true });
        fs.writeFileSync(path.join(CACHE(iso.dir), 'provider-catalog-cache.json'), JSON.stringify({
          fetchedAt: Date.now(),
          catalog: { models: [{ provider: 'opencode', id: 'fc', canonical: 'fc', blended_cost: 0, context }] },
        }));
      };
      writeCatalog(111111);
      seen = await setupV2(iso.dir, { catalogReloadTtlMs: 0 });
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      let st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.limits?.context, 111111, 'precondition: setup catalog limit');
      writeCatalog(222222);
      await seen.context({ sessionID: 's1', model: { ...FREE }, messages: [], agent: 'review' });
      st = JSON.parse(fs.readFileSync(path.join(CACHE(iso.dir), 'status-s1.json'), 'utf8'));
      assert.equal(st.limits?.context, 222222, 'reloaded catalog limit after TTL expiry');
    } finally {
      await seen?.cleanup?.().catch(() => {});
      iso.restore();
    }
  });
});
