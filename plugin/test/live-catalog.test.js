'use strict';

/**
 * Live provider catalog + availability + chain failover (F4).
 *
 * Covers the plugin-side half of the shared selection chain:
 * - `shared/live-catalog.js` normalization / availability assembly;
 * - `shared/select.js resolveModel` expanding the task's ranked list into
 *   concrete provider/model candidates via the shared chain core.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('os');
const path = require('node:path');

const {
  normalizeInventory,
  availabilityFromLive,
  fetchLiveInventory,
  liveAvailability,
} = require('../src/shared/live-catalog');
const { clearUsageVeto } = require('../src/shared/usage');
const { resolveModel, normalizeOptions, clearQuotaCache } = require('../src/shared/select');
const { seedCache } = require('./helpers');

const CATALOG = {
  models: [
    { provider: 'opencode', id: 'muse-spark-1.3-contributor-free', blended_cost: 0, context: 200000 },
    { provider: 'opencode-go', id: 'gpt-5.6-luna', blended_cost: 0.45, context: 1050000 },
  ],
};

function seedTaskEntry(dir) {
  seedCache(
    dir,
    {
      'task-types': {
        review: {
          go: 'opencode-go/gpt-5.6-luna',
          free: 'opencode/muse-spark-1.3-contributor-free',
          think: 'default',
          ranked: [
            { model: 'opencode/muse-spark-1.3-contributor-free', score: 95, blended_cost: 0, context: 200000 },
            { model: 'opencode-go/gpt-5.6-luna', score: 93, blended_cost: 0.45, context: 1050000 },
          ],
        },
      },
    },
    );
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-live-'));
}

describe('live catalog normalization', () => {
  it('normalizes a bare models array into per-provider enabled flags', () => {
    const inv = normalizeInventory({
      models: [
        { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free', enabled: true },
        { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', enabled: false },
      ],
    });
    assert.ok(inv);
    // One enabled model keeps the provider available; a fully disabled
    // provider reads as unavailable.
    assert.equal(inv.providers.opencode, true);
    const off = normalizeInventory({
      models: [
        { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', enabled: false },
      ],
    });
    assert.equal(off.providers.opencode, false);
    assert.equal(off.models.length, 1);
  });

  it('normalizes a providers array envelope with group-scoped ids', () => {
    const inv = normalizeInventory({
      providers: [{ id: 'opencode-go', models: [{ id: 'gpt-5.6-luna', enabled: true }] }],
    });
    assert.ok(inv);
    assert.equal(inv.providers['opencode-go'], true);
    assert.equal(inv.models.length, 1);
    assert.equal(inv.models[0].providerID, 'opencode-go');
  });

  it('returns null for unusable payloads', () => {
    assert.equal(normalizeInventory(null), null);
    assert.equal(normalizeInventory({ nope: 1 }), null);
  });
});

describe('live availability assembly', () => {
  it('flags providers disabled by the live inventory', () => {
    const avail = availabilityFromLive({
      inventory: { providers: { opencode: false }, models: [{ providerID: 'opencode', id: 'x', enabled: false }] },
      usage: null,
      latchData: null,
    });
    assert.equal(avail.providers.opencode, false);
    assert.deepEqual(avail.latched, []);
  });

  it('marks the go plan spent as a zero-budget (chain skips go rows)', () => {
    const now = Date.now();
    const avail = availabilityFromLive({
      inventory: { providers: { opencode: true }, models: [{ providerID: 'opencode', id: 'x', enabled: true }] },
      // fetchedAt matters: without it the snapshot is unusable and the veto
      // never runs (the old test passed for that wrong reason).
      usage: {
        fetchedAt: now,
        source: 'limits',
        go: { rolling: { percent: 100, limited: true }, weekly: { percent: null, limited: false }, monthly: { percent: null, limited: false } },
        budgets: [],
      },
      latchData: null,
      now,
    });
    assert.deepEqual(avail.providers['opencode-go'], { budget_remaining: 0 });
    assert.equal(avail.providers.opencode, true);
  });

  it('threads the token into the soft-veto hysteresis', () => {
    clearUsageVeto();
    try {
      const now = Date.now();
      const usage = (percent) => ({
        fetchedAt: now,
        source: 'limits',
        go: { monthly: { percent, limited: false, resetsAt: null }, rolling: null, weekly: null },
        budgets: [],
      });
      // The soft veto is account-keyed: tokenless callers only see hard vetoes.
      assert.equal(availabilityFromLive({ inventory: null, usage: usage(96), latchData: null, now }).providers['opencode-go'], undefined);
      assert.deepEqual(
        availabilityFromLive({ inventory: null, usage: usage(96), latchData: null, now, token: 'tok-soft' }).providers['opencode-go'],
        { budget_remaining: 0 },
      );
      // Hysteresis: sticky at 92, re-admitted at 50.
      assert.deepEqual(
        availabilityFromLive({ inventory: null, usage: usage(92), latchData: null, now, token: 'tok-soft' }).providers['opencode-go'],
        { budget_remaining: 0 },
      );
      assert.equal(
        availabilityFromLive({ inventory: null, usage: usage(50), latchData: null, now, token: 'tok-soft' }).providers['opencode-go'],
        undefined,
      );
    } finally {
      clearUsageVeto();
    }
  });

  it('collects freshly latched free refs', () => {
    const latchData = {
      version: 2,
      models: {
        'opencode/muse-spark-1.3-contributor-free': { at: Date.now() - 1000, until: Date.now() + 10000, kind: 'exhaustion' },
      },
    };
    const avail = availabilityFromLive({ inventory: null, usage: null, latchData });
    assert.deepEqual(avail.latched, ['opencode/muse-spark-1.3-contributor-free']);
  });
});

describe('live inventory fetch', () => {
  it('returns the first inventory the fake server answers', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ models: [{ providerID: 'opencode', id: 'muse-spark-1.3-contributor-free', enabled: true }] }),
    });
    try {
      const inv = await fetchLiveInventory({ env: { OPENCODE_PORT: '4599' }, fetchFn: globalThis.fetch });
      assert.ok(inv);
      assert.equal(inv.providers.opencode, true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('returns null when no local port answers', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error('no server');
    };
    try {
      const inv = await fetchLiveInventory({ env: { OPENCODE_PORT: '4598' }, fetchFn: globalThis.fetch });
      assert.equal(inv, null);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('forwards the token so the soft veto applies in the assembled availability', async () => {
    clearUsageVeto();
    try {
      const now = Date.now();
      const fetchFn = async () => ({
        ok: true,
        json: async () => ({ models: [{ providerID: 'opencode', id: 'x', enabled: true }] }),
      });
      const usage = {
        fetchedAt: now,
        source: 'limits',
        go: { monthly: { percent: 96, limited: false }, rolling: null, weekly: null },
        budgets: [],
      };
      const avail = await liveAvailability({ env: { OPENCODE_PORT: '4596' }, fetchFn, token: 'tok-live', usage, now });
      assert.deepEqual(avail.providers['opencode-go'], { budget_remaining: 0 });
      assert.equal(avail.usage, usage);
    } finally {
      clearUsageVeto();
    }
  });
});

describe('resolveModel provider chain (F4)', () => {
  it('picks the free chain candidate for a free task', async () => {
    const dir = tmpDir();
    seedTaskEntry(dir);
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    try {
      clearQuotaCache();
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir,
        catalog: CATALOG,
        availability: { providers: {}, latched: [] },
      });
      assert.equal(picked.model, 'opencode/muse-spark-1.3-contributor-free');
      assert.equal(picked.tier, 'free');
      assert.deepEqual(picked.chain, ['opencode/muse-spark-1.3-contributor-free']);
    } finally {
      clearQuotaCache();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls through a disabled free provider to the next chain candidate', async () => {
    const dir = tmpDir();
    seedTaskEntry(dir);
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    try {
      clearQuotaCache();
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir,
        catalog: CATALOG,
        availability: { providers: { opencode: false }, latched: [] },
      });
      assert.equal(picked.model, 'opencode-go/gpt-5.6-luna');
      assert.equal(picked.tier, 'go');
    } finally {
      clearQuotaCache();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails over via tried refs: skip the free pick, take the next candidate', async () => {
    const dir = tmpDir();
    seedTaskEntry(dir);
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    try {
      clearQuotaCache();
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir,
        catalog: CATALOG,
        availability: { providers: {}, latched: [] },
        tried: ['opencode/muse-spark-1.3-contributor-free'],
      });
      assert.equal(picked.model, 'opencode-go/gpt-5.6-luna');
      assert.deepEqual(picked.chain, ['opencode-go/gpt-5.6-luna']);
    } finally {
      clearQuotaCache();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns the legacy pick when no catalog is available', async () => {
    const dir = tmpDir();
    seedTaskEntry(dir);
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    try {
      clearQuotaCache();
      const picked = await resolveModel({
        taskType: 'review',
        opts: normalizeOptions({ tier: 'free' }),
        cacheDir,
        availability: { providers: {}, latched: [] },
      });
      assert.equal(picked.model, 'opencode/muse-spark-1.3-contributor-free');
      assert.deepEqual(picked.chain, []); // no catalog → no chain (empty)
    } finally {
      clearQuotaCache();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('console-prefixed runtime ids', () => {
  it('normalizeInventory canonicalizes console-* provider ids to catalog slugs', () => {
    const inv = normalizeInventory({
      models: [
        { providerID: 'console-openrouter', id: 'nvidia/nemotron-3.5-lightning:free', enabled: true },
        { providerID: 'console-openrouter', id: 'google/gemma-4-26b-a4b-it:free', enabled: false },
      ],
    });
    assert.ok(inv);
    assert.deepEqual(Object.keys(inv.providers), ['openrouter']);
    assert.equal(inv.providers.openrouter, true);
    assert.equal(inv.models[0].providerID, 'openrouter');
    assert.equal(inv.models[1].providerID, 'openrouter');
  });

  it('availabilityFromLive matches console inventory against catalog-slugged rows', () => {
    const inv = normalizeInventory({
      models: [{ providerID: 'console-vercel-ai-gateway', id: 'nvidia/nemotron-3.5-lightning-free', enabled: true }],
    });
    const avail = availabilityFromLive({ inventory: inv, usage: null, latchData: null });
    assert.equal(avail.providers['vercel-ai-gateway'], true);
    assert.ok(avail.models.has('vercel-ai-gateway/nvidia/nemotron-3.5-lightning-free'));
    assert.equal(avail.models.has('console-vercel-ai-gateway/nvidia/nemotron-3.5-lightning-free'), false);
  });

  it('canonicalizes legacy console-prefixed latch keys so they still match rows', () => {
    const latchData = {
      version: 2,
      models: {
        'console-openrouter/openrouter/free': { at: Date.now() - 1000, until: Date.now() + 10000, kind: 'paid-limit' },
      },
    };
    const avail = availabilityFromLive({ inventory: null, usage: null, latchData });
    assert.deepEqual(avail.latched, ['openrouter/openrouter/free']);
  });
});

describe('cache freshness (one rule for every loader)', () => {
  const { isCacheFresh, loadCatalogFor } = require('../src/shared/select');

  it('isCacheFresh requires a past timestamp strictly inside the window', () => {
    assert.equal(isCacheFresh(1000, 1000, 1500), true, 'age 500 < window');
    assert.equal(isCacheFresh(1000, 1000, 2000), false, 'age == window');
    assert.equal(isCacheFresh(1000, 0, 1000), false, 'window 0 = always refetch');
    assert.equal(isCacheFresh(2000, 1000, 1000), false, 'future timestamp');
    assert.equal(isCacheFresh('x', 1000, 1000), false);
    assert.equal(isCacheFresh(1000, 'x', 1000), false);
  });

  it('catalogRefreshMinutes 0 refetches instead of reusing the cache', async () => {
    const dir = tmpDir();
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'provider-catalog-cache.json'),
      JSON.stringify({ fetchedAt: Date.now(), catalog: { models: [{ provider: 'p', id: 'cached' }] } }),
    );
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return { ok: true, json: async () => ({ models: [{ provider: 'p', id: 'remote' }] }) };
    };
    try {
      const remote = await loadCatalogFor(
        { catalogUrl: 'https://x/catalog.json', catalogRefreshMinutes: 0 },
        cacheDir,
      );
      assert.equal(calls, 1, 'refresh 0 = always refetch');
      assert.deepEqual(remote, { models: [{ provider: 'p', id: 'remote' }] });
      // The default window reuses what the refetch just wrote.
      const cached = await loadCatalogFor({ catalogUrl: 'https://x/catalog.json' }, cacheDir);
      assert.equal(calls, 1);
      assert.deepEqual(cached, remote);
    } finally {
      globalThis.fetch = realFetch;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a future fetchedAt is refetched, not trusted', async () => {
    const dir = tmpDir();
    const cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'provider-catalog-cache.json'),
      JSON.stringify({ fetchedAt: Date.now() + 60 * 60 * 1000, catalog: { models: [{ provider: 'p', id: 'skewed' }] } }),
    );
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return { ok: true, json: async () => ({ models: [{ provider: 'p', id: 'remote' }] }) };
    };
    try {
      const got = await loadCatalogFor({ catalogUrl: 'https://x/catalog.json' }, cacheDir);
      assert.equal(calls, 1, 'clock-skewed cache is not fresh');
      assert.deepEqual(got, { models: [{ provider: 'p', id: 'remote' }] });
    } finally {
      globalThis.fetch = realFetch;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
