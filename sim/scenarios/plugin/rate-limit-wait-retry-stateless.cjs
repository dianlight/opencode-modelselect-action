'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode-go/free-b', score: 99, blended_cost: 0 },
  { model: 'opencode/free-a', score: 98, blended_cost: 0 },
];
const catalogModels = [
  { provider: 'opencode-go', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
  { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
];

// Stateless chain exhaustion waits out a fresh rate-limit latch (bounded by
// the total sleep budget) and retries ONLY the trigger ref from its detail.
module.exports = {
  id: 'plugin/rate-limit-wait-retry-stateless',
  component: 'plugin',
  title: 'stateless chain exhaustion waits for the rate-limit end and retries the trigger ref',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/free-b',
              free: 'opencode-go/free-b',
              ranked: chain,
              free_ranked: chain,
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { opencode: {}, 'opencode-go': {} }, models: catalogModels },
      },
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          '*': {
            at: now,
            until: now + 300,
            kind: 'rate-limit',
            detail: 'http 429 (opencode/free-a)',
            updatedAt: now,
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', rateLimitRetryBudgetMs: 600 },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        responses: [
          { status: 200, response: '{}' },
          { status: 429, response: JSON.stringify({ error: { message: 'rate limit exceeded' } }) },
          { status: 200, response: '{}' },
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyWireModels: ['free-b', 'free-a'],
      freeQuotaNotContains: 'http 429 (opencode/free-a)',
    },
  },
};
