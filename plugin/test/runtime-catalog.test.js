'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { classifyModelMissing, classifyFreeFailure } = require('../src/shared/core/free-quota');
const { buildV2Chain } = require('../src/shared/core/registry');
const { availabilityFromLive, normalizeInventory } = require('../src/shared/live-catalog');
const {
  inventoryKeySet,
  freshInventoryKeys,
  writeRuntimeInventory,
  readRuntimeInventory,
  recordModelMiss,
  clearModelMiss,
  readCatalogMisses,
  modelMissFresh,
} = require('../src/shared/runtime-catalog');

const REGISTRY = {
  schema_version: 2,
  models: {
    'qwen3-8-flash': {
      id: 'qwen3-8-flash',
      score: 86,
      variants: [
        { provider: 'opencode', model: 'qwen3.8-flash', free: false, cost: 0.23 },
        { provider: 'opencode-go', model: 'qwen3.8-flash', free: false, cost: 0.23 },
      ],
    },
  },
};

test('catalog miss is distinct from upstream exhaustion', () => {
  assert.equal(classifyModelMissing({ _tag: 'ModelNotFoundError', providerID: 'opencode', modelID: 'qwen3.8-flash' }), true);
  assert.equal(classifyModelMissing(new Error('Model unavailable: opencode/qwen3.8-flash')), true);
  assert.equal(classifyModelMissing(new Error('Model does not exist: opencode/qwen3.8-flash')), true);
  assert.equal(classifyModelMissing(new Error('Model is unavailable.')), false);
  assert.equal(classifyModelMissing(new Error('rate limit exceeded')), false);
  // The upstream wording still latches a rotated free model.
  assert.equal(classifyFreeFailure(0, 'Upstream request failed: Model is unavailable.').exhausted, true);
});

test('v2 chain skips a variant the runtime does not serve', () => {
  const task = { model: 'qwen3-8-flash', score: 86 };
  const availability = { providers: { opencode: true, 'opencode-go': true }, latched: [], models: new Set(['opencode-go/qwen3.8-flash']) };
  const chain = buildV2Chain({ taskEntry: task, registry: REGISTRY, availability, preference: 'free-first' });
  assert.equal(chain.length, 1);
  assert.equal(chain[0].ref, 'opencode-go/qwen3.8-flash');

  // No inventory -> unchanged behavior: both variants survive, cheapest and
  // alphabetically first wins.
  const open = buildV2Chain({ taskEntry: task, registry: REGISTRY, availability: { providers: {}, latched: [] }, preference: 'free-first' });
  assert.equal(open[0].ref, 'opencode/qwen3.8-flash');
});

test('live availability exposes only enabled model keys', () => {
  const avail = availabilityFromLive({
    inventory: {
      providers: { opencode: true },
      models: [
        { providerID: 'opencode', id: 'hy4-flash-free', enabled: true },
        { providerID: 'opencode', id: 'qwen3.8-flash', enabled: false },
      ],
    },
    usage: null,
    latchData: null,
  });
  assert.deepEqual([...avail.models], ['opencode/hy4-flash-free']);
  assert.equal(availabilityFromLive({ inventory: null, usage: null, latchData: null }).models, undefined);
});

test('inventory snapshot and miss ledger are fail-soft and time-bounded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-runtime-'));
  try {
    const cache = path.join(dir, '.opencode', '.modelselect-cache');
    fs.mkdirSync(cache, { recursive: true });
    const now = Date.now();
    fs.writeFileSync(path.join(cache, 'runtime-inventory.json'), JSON.stringify({
      fetchedAt: now,
      models: [{ providerID: 'opencode-go', id: 'qwen3.8-flash', enabled: true }],
    }));
    assert.deepEqual([...freshInventoryKeys(cache, now)], ['opencode-go/qwen3.8-flash']);
    assert.equal(freshInventoryKeys(cache, now + 61_000), null);
    // A future fetchedAt (clock skew) must not satisfy the TTL.
    fs.writeFileSync(path.join(cache, 'runtime-inventory.json'), JSON.stringify({
      fetchedAt: now + 60_000,
      models: [{ providerID: 'opencode-go', id: 'qwen3.8-flash', enabled: true }],
    }));
    assert.equal(freshInventoryKeys(cache, now), null);
    fs.writeFileSync(path.join(cache, 'runtime-inventory.json'), JSON.stringify({
      fetchedAt: now,
      models: [{ providerID: 'opencode-go', id: 'qwen3.8-flash', enabled: true }],
    }));
    assert.deepEqual([...inventoryKeySet({ models: [{ providerID: 'opencode', id: 'x', enabled: false }] })], []);

    const miss = recordModelMiss(cache, 'opencode/qwen3.8-flash', { now, source: 'retry' });
    assert.equal(miss.count, 1);
    assert.equal(modelMissFresh(cache, 'opencode/qwen3.8-flash', now + 1000), true);
    assert.equal(modelMissFresh(cache, 'opencode-go/qwen3.8-flash', now + 1000), false);
    assert.equal(readCatalogMisses(cache, now + 16 * 60_000).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('inventory keys canonicalize console-prefixed runtime ids', () => {
  const keys = inventoryKeySet({
    fetchedAt: Date.now(),
    models: [
      { providerID: 'console-openrouter', id: 'nvidia/nemotron-3.5-lightning:free', enabled: true },
      { providerID: 'openrouter', id: 'nvidia/nemotron-3.5-super-vl:free', enabled: true },
      { providerID: 'console-openrouter', id: 'disabled-model', enabled: false },
    ],
  });
  assert.deepEqual([...keys].sort(), [
    'openrouter/nvidia/nemotron-3.5-lightning:free',
    'openrouter/nvidia/nemotron-3.5-super-vl:free',
  ]);
});

test('writeRuntimeInventory canonicalizes ids and refuses empty sources', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rt-'));
  try {
    // An empty source must never clobber a good snapshot.
    assert.equal(writeRuntimeInventory(dir, [], Date.now()), null);
    assert.equal(readRuntimeInventory(dir), null);
    const snap = writeRuntimeInventory(
      dir,
      [
        { providerID: 'console-openrouter', id: 'openrouter/free', enabled: true },
        { providerID: '', id: 'orphan' },
      ],
      Date.now(),
    );
    assert.ok(snap);
    assert.equal(snap.models.length, 1);
    assert.equal(snap.models[0].providerID, 'openrouter');
    const reread = readRuntimeInventory(dir);
    assert.equal(reread.models[0].providerID, 'openrouter');
    const keys = freshInventoryKeys(dir, Date.now());
    assert.ok(keys && keys.has('openrouter/openrouter/free'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clearModelMiss drops virtual-anchor misses without touching failover misses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-clear-'));
  try {
    const now = Date.now();
    recordModelMiss(dir, 'modelselect/auto-rosetta', { now, source: 'gateway-limits' });
    recordModelMiss(dir, 'opencode/qwen3.8-flash', { now, source: 'http.request' });
    clearModelMiss(dir, ['modelselect/auto-rosetta', 'modelselect/auto-small'], now);
    assert.equal(modelMissFresh(dir, 'modelselect/auto-rosetta', now + 1000), false);
    assert.equal(modelMissFresh(dir, 'opencode/qwen3.8-flash', now + 1000), true);
    assert.deepEqual(readCatalogMisses(dir, now + 1000).map((e) => e.key), ['opencode/qwen3.8-flash']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeInventory preserves gateway context_length and max_completion_tokens', () => {
  const inv = normalizeInventory({
    models: [{ providerID: 'opencode', id: 'gw-model', enabled: true, context_length: 1000000, max_completion_tokens: 64000 }],
  });
  assert.equal(inv.models[0].context, 1000000);
  assert.equal(inv.models[0].output, 64000);
});

test('v2 chain keeps a variant the runtime serves under a console-prefixed id', () => {
  const registry = {
    schema_version: 2,
    models: {
      'qwen3-8-flash': {
        id: 'qwen3-8-flash',
        score: 86,
        variants: [
          { provider: 'opencode', model: 'qwen3.8-flash', free: false, cost: 0.23 },
          { provider: 'openrouter', model: 'qwen3.8-flash', free: false, cost: 0.1 },
        ],
      },
    },
  };
  // The runtime reports the console-prefixed id; the chain row carries the
  // catalog slug. The gate must still see the row as served.
  const inv = normalizeInventory({
    models: [{ providerID: 'console-openrouter', id: 'qwen3.8-flash', enabled: true }],
  });
  const availability = {
    providers: inv.providers,
    latched: [],
    models: inventoryKeySet({ fetchedAt: Date.now(), models: inv.models }),
  };
  const chain = buildV2Chain({ taskEntry: { model: 'qwen3-8-flash', score: 86 }, registry, availability, preference: 'free-first' });
  assert.deepEqual(chain.map((r) => r.ref), ['openrouter/qwen3.8-flash']);
});
