'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode/free-a', score: 99, blended_cost: 0 },
  { model: 'opencode-go/free-b', score: 98, blended_cost: 0 },
];
const catalogModels = [
  { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
  { provider: 'opencode-go', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
];

// When a session chain exhausts, a fresh shared 429 latch whose detail names
// the trigger ref must be waited out (bounded by the total sleep budget) and
// that exact ref retried in rate-limit end order before surfacing the error.
module.exports = {
  id: 'plugin/rate-limit-wait-retry-session',
  component: 'plugin',
  title: 'session chain exhaustion waits for the rate-limit end and retries the trigger ref',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/free-b', free: 'opencode/free-a', ranked: chain } } },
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
            until: now + 500,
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
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: { status: 500 },
      },
    },
    { hook: 'retry', with: { sessionID: 's1', model: { providerID: 'opencode', id: 'free-a' }, error: { type: 'transport', message: 'stream failed' }, decision: { retry: false } } },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'free-b' },
        response: { status: 500 },
      },
    },
    { hook: 'retry', with: { sessionID: 's1', model: { providerID: 'opencode-go', id: 'free-b' }, error: { type: 'transport', message: 'stream failed' }, decision: { retry: false } } },
  ],
  expect: {
    plugin: {
      decisionRetryCount: 2,
      switchTarget: { providerID: 'opencode', id: 'free-a' },
      freeQuotaNotContains: 'http 429 (opencode/free-a)',
    },
  },
};
