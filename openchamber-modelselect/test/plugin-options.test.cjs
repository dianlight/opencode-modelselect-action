'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

describe('buildPluginOptions — rateLimitRetryBudgetMs', () => {
  it('writes the configured budget and drops the kebab-case alias', async () => {
    const { buildPluginOptions } = await import('../service/src/store.js');
    const next = buildPluginOptions(
      { 'rate-limit-retry-budget-ms': 60000, futureOption: { keep: true } },
      { rateLimitRetryBudgetMs: 120000 },
    );
    assert.equal(next.rateLimitRetryBudgetMs, 120000);
    assert.equal('rate-limit-retry-budget-ms' in next, false);
    assert.deepEqual(next.futureOption, { keep: true });
  });

  it('accepts 0 (disabled) and preserves a manual value on a partial save', async () => {
    const { buildPluginOptions } = await import('../service/src/store.js');
    assert.equal(buildPluginOptions({}, { rateLimitRetryBudgetMs: 0 }).rateLimitRetryBudgetMs, 0);
    const next = buildPluginOptions({ rateLimitRetryBudgetMs: 90000 }, { tier: 'free' });
    assert.equal(next.rateLimitRetryBudgetMs, 90000, 'partial save leaves an unmanaged option alone');
  });
});

describe('buildPluginOptions — waitMaxMs', () => {
  it('writes the configured cap and drops the kebab-case alias', async () => {
    const { buildPluginOptions } = await import('../service/src/store.js');
    const next = buildPluginOptions(
      { 'wait-max-ms': 3600000, futureOption: { keep: true } },
      { waitMaxMs: 7200000 },
    );
    assert.equal(next.waitMaxMs, 7200000);
    assert.equal('wait-max-ms' in next, false);
    assert.deepEqual(next.futureOption, { keep: true });
  });

  it('preserves a manual cap on a partial save', async () => {
    const { buildPluginOptions } = await import('../service/src/store.js');
    const next = buildPluginOptions({ waitMaxMs: 1800000 }, { tier: 'free' });
    assert.equal(next.waitMaxMs, 1800000, 'partial save leaves an unmanaged option alone');
    assert.equal('waitMaxMs' in buildPluginOptions({}, { tier: 'free' }), false);
  });
});
