'use strict';

// A ref abandoned by the attempt timeout in this request must not be re-added
// when stateless chain exhaustion consults rate-limit latches: the seeded '*'
// latch names slow-1 as its 429 trigger, but slow-1 is hung, not rate-limited.
const now = Date.now();
const chain = [
  { model: 'opencode/slow-1', score: 99, blended_cost: 0 },
  { model: 'opencode/free-a', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
}));
const unavailable = JSON.stringify({ error: { message: 'Service Unavailable' } });

module.exports = {
  id: 'plugin/proxy-slow-ref-rate-limit-retry',
  component: 'plugin',
  title: 'rate-limit retry never re-adds a ref that timed out in the same request',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode/free-a',
              free: 'opencode/slow-1',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode/free-a', score: 90, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { opencode: {} }, models: catalogModels },
      },
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          '*': {
            at: now,
            until: now + 300,
            kind: 'rate-limit',
            detail: 'http 429 (opencode/slow-1)',
            updatedAt: now,
          },
        },
      },
    },
  },
  options: {
    tier: 'free',
    taskType: 'review',
    verbose: true,
    proxyAttemptTimeoutMs: 80,
    proxyWalkDeadlineMs: 60000,
    rateLimitRetryBudgetMs: 900,
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // Reply 0 is the startup inventory probe; slow-1 hangs and aborts,
        // free-a returns 503, then the rate-limit retry skips slow-1.
        responses: [
          { status: 200, response: '{}' },
          { status: 503, response: unavailable },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyWireModels: ['slow-1', 'free-a'],
      freeQuotaNotContains: 'http 429 (opencode/slow-1)',
    },
  },
};
