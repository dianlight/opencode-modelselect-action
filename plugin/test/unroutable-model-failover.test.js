'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  buildV2Chain,
  excludedVariants,
} = require('../src/shared/core/registry');
const {
  modelPresent,
  nextCandidate,
  normalizeRef,
  refKey,
  exclusionReason,
} = require('../src/shared/core/chain');
const { formatFailoverSummary } = require('../src/shared/select');
const { recordModelMiss, readCatalogMisses } = require('../src/shared/runtime-catalog');

const HAIKU = 'opencode/claude-haiku-5-5';
const HAIKU_GO = 'opencode-go/claude-haiku-5-5';

test('provider refs normalize without confusing opencode and opencode-go', () => {
  assert.equal(normalizeRef(` ${HAIKU} `), HAIKU);
  assert.equal(refKey({ providerID: 'OPENCODE', modelID: 'claude-haiku-5-5' }), HAIKU);
  assert.notEqual(refKey(HAIKU), refKey(HAIKU_GO));
  assert.equal(nextCandidate([{ ref: HAIKU_GO }], [` ${HAIKU} `]).ref, HAIKU_GO);
  assert.equal(nextCandidate([{ ref: HAIKU }], [`OPENCODE/claude-haiku-5-5`]), null);
});

test('runtime inventory filters the exact unavailable variant and preserves other variants', () => {
  const task = { model: 'claude-haiku-5-5', score: 91.4 };
  const registry = {
    schema_version: 2,
    models: {
      'claude-haiku-5-5': {
        id: 'claude-haiku-5-5',
        score: 91.4,
        variants: [
          { provider: 'opencode', model: 'claude-haiku-5-5', free: false, cost: 0.2 },
          { provider: 'opencode-go', model: 'claude-haiku-5-5', free: false, cost: 0.2 },
        ],
      },
    },
  };
  const availability = {
    providers: { opencode: true, 'opencode-go': true },
    latched: [],
    models: new Set([HAIKU_GO]),
  };
  const chain = buildV2Chain({ taskEntry: task, registry, availability, tier: 'go' });
  assert.deepEqual(chain.map((c) => c.ref), [HAIKU_GO]);
  assert.equal(modelPresent(availability, { provider: 'opencode', id: 'claude-haiku-5-5' }), false);
  assert.equal(modelPresent(availability, { provider: 'opencode-go', id: 'claude-haiku-5-5' }), true);
  assert.equal(exclusionReason(
    { provider: 'opencode', id: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
    { availability },
  ), 'not in runtime inventory');
  const excluded = excludedVariants({ taskEntry: task, registry, availability, tier: 'go' });
  assert.ok(excluded.some((e) => e.ref === HAIKU && e.reason === 'not in runtime inventory'));
});

test('known catalog misses are chain exclusions even without a live inventory snapshot', () => {
  const row = { provider: 'opencode', id: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 };
  const availability = { providers: {}, latched: [], catalogMisses: [{ key: HAIKU, reason: 'catalog-miss' }] };
  assert.equal(modelPresent(availability, row), true);
  assert.equal(exclusionReason(row, { availability }), 'catalog-miss');
});

test('catalog miss ledger stores normalized refs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-unroutable-'));
  try {
    recordModelMiss(dir, ` ${HAIKU} `, { source: 'retry' });
    const misses = readCatalogMisses(dir);
    assert.equal(misses.length, 1);
    assert.equal(misses[0].key, HAIKU);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('terminal chain failover report is not truncated and includes every skipped model and reason', () => {
  const tried = Array.from({ length: 20 }, (_, i) => ({ ref: `opencode-go/m${i}`, reason: `error:${i}` }));
  const excluded = [
    { ref: HAIKU, reason: 'not in runtime inventory' },
    { ref: 'opencode-go/unconfigured', reason: 'no budget remaining' },
  ];
  const line = formatFailoverSummary([...tried, ...excluded], null);
  assert.match(line, /excluded 22:/);
  assert.ok(!line.includes('+more'));
  assert.match(line, new RegExp(`${HAIKU} \\(not in runtime inventory\\)`));
  assert.match(line, /opencode-go\/unconfigured \(no budget remaining\)/);
  assert.match(line, /opencode-go\/m19 \(error:19\)/);
  assert.match(line, /no candidate left/);
});

test('failover report separates blocked refs, gate exclusions and untried candidates', () => {
  const line = formatFailoverSummary(
    {
      items: [
        { ref: 'opencode/a', reason: 'catalog-miss' },
        { ref: 'opencode/b', reason: 'paid-limit' },
      ],
      excluded: Array.from({ length: 4 }, (_, i) => ({ ref: `opencode/v${i}`, reason: 'not in runtime inventory' })),
      notTried: ['opencode-go/fallback'],
    },
    'opencode/free',
  );
  assert.equal(
    line,
    '[modelselect] chain failover — excluded 6: opencode/a (catalog-miss), opencode/b (paid-limit), '
      + 'opencode/v0 (not in runtime inventory), opencode/v1 (not in runtime inventory), +2 more (same reason); '
      + 'using opencode/free; not tried 1: opencode-go/fallback',
  );
  assert.ok(!line.includes('opencode-go/fallback (not in runtime inventory)'));
});

test('full-detail failover report keeps every gate exclusion (status/doctor path)', () => {
  const excluded = Array.from({ length: 20 }, (_, i) => ({ ref: `opencode/v${i}`, reason: 'not in runtime inventory' }));
  const line = formatFailoverSummary({ items: [{ ref: 'opencode/a', reason: 'catalog-miss' }], excluded, notTried: [] }, null, Infinity);
  assert.match(line, /excluded 21:/);
  assert.match(line, /opencode\/v19 \(not in runtime inventory\)/);
  assert.ok(!line.includes('more (same reason)'));
  assert.match(line, /no candidate left/);
});
