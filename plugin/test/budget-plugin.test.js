'use strict';

/**
 * max-cost budget selection in the plugin: the shared core decision
 * (`core/budget.js selectWithinBudget`) and its fail-soft application in
 * `shared/select.js resolveModel` (a budget cap must never throw into a
 * turn when no `fallbackModel` is configured).
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { seedCache, isolateAuth } = require('./helpers');
const { selectWithinBudget } = require('../src/shared/core/budget');
const { normalizeOptions, resolveModel, clearQuotaCache } = require('../src/shared/select');

const entry = (rows) => ({ go: 'opencode-go/paid', free: 'opencode/free', go_ranked: rows });

describe('selectWithinBudget', () => {
  it('keeps a recommended row that fits and returns its canonical row spelling', () => {
    const out = selectWithinBudget(
      entry([
        { model: 'opencode/free', score: 90, blended_cost: 0 },
        { model: 'opencode-go/paid', score: 95, blended_cost: 1 },
      ]),
      'code',
      'go',
      'paid', // bare alias of the ranked row
      2,
    );
    // A bare alias resolves to the canonical ranked row, never a
    // provider-less model the plugin could not dispatch.
    assert.deepEqual(out, { model: 'opencode-go/paid', cost: '1' });
  });

  it('preserves an already provider-qualified recommendation (action contract)', () => {
    const out = selectWithinBudget(
      entry([{ model: 'opencode-go/model-a', score: 90, blended_cost: 5 }]),
      'code',
      'go',
      'OpenCode-Go/MODEL-A',
      10,
    );
    assert.deepEqual(out, { model: 'OpenCode-Go/MODEL-A', cost: '5' });
  });

  it('falls back to the best ranked row within budget', () => {
    const out = selectWithinBudget(
      entry([
        { model: 'opencode-go/expensive', score: 99, blended_cost: 5 },
        { model: 'opencode-go/cheap', score: 90, blended_cost: 0.2 },
      ]),
      'code',
      'go',
      'opencode-go/expensive',
      1,
    );
    assert.deepEqual(out, { model: 'opencode-go/cheap', cost: '0.2' });
  });

  it('reports no fitting row with a hint', () => {
    const out = selectWithinBudget(
      entry([{ model: 'opencode-go/expensive', score: 99, blended_cost: 5 }]),
      'code',
      'go',
      'opencode-go/expensive',
      1,
    );
    assert.equal(out.model, null);
    assert.match(out.hint, /cheapest ranked model costs \$5\/1M/);
  });

  it('still throws for a missing ranking (core contract)', () => {
    assert.throws(
      () => selectWithinBudget({ go: 'x/y' }, 'code', 'go', 'x/y', 1),
      /needs a 'go_ranked'/,
    );
  });
});

describe('resolveModel max-cost fail-soft', () => {
  let dir;
  let cacheDir;
  let restoreAuth;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-budget-'));
    restoreAuth = isolateAuth(dir);
    cacheDir = path.join(dir, '.opencode', '.modelselect-cache');
    clearQuotaCache();
  });
  afterEach(() => {
    restoreAuth();
    clearQuotaCache();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the pick when the ranking is missing (no throw, no fallbackModel)', async () => {
    seedCache(dir, { 'task-types': { code: { go: 'opencode-go/paid', free: 'opencode/free' } } });
    const r = await resolveModel({
      taskType: 'code',
      opts: normalizeOptions({ tier: 'go', maxCost: 1 }),
      cacheDir,
    });
    assert.equal(r.model, 'opencode-go/paid');
  });

  it('keeps the pick when nothing fits and no fallbackModel is set', async () => {
    seedCache(dir, {
      'task-types': {
        code: {
          go: 'opencode-go/paid',
          free: 'opencode/free',
          go_ranked: [{ model: 'opencode-go/paid', score: 90, blended_cost: 5 }],
        },
      },
    });
    const r = await resolveModel({
      taskType: 'code',
      opts: normalizeOptions({ tier: 'go', maxCost: 1 }),
      cacheDir,
    });
    assert.equal(r.model, 'opencode-go/paid');
  });

  it('uses fallbackModel when nothing fits and one is configured', async () => {
    seedCache(dir, {
      'task-types': {
        code: {
          go: 'opencode-go/paid',
          free: 'opencode/free',
          go_ranked: [{ model: 'opencode-go/paid', score: 90, blended_cost: 5 }],
        },
      },
    });
    const r = await resolveModel({
      taskType: 'code',
      opts: normalizeOptions({ tier: 'go', maxCost: 1, fallbackModel: 'opencode/fb' }),
      cacheDir,
    });
    assert.equal(r.model, 'opencode/fb');
    assert.match(r.source, /\+fallback/);
  });
});
