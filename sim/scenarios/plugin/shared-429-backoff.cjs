'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode/free-a', score: 99, blended_cost: 0 },
  { model: 'opencode/free-b', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
}));

// A 429 is account-wide, so it must write ONE shared backoff entry under the
// legacy global key instead of a per-model hour.
module.exports = {
  id: 'plugin/shared-429-backoff',
  component: 'plugin',
  title: 'a stateless 429 writes one shared global backoff, not a per-model latch',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/free-a',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode-go/small-go', score: 97, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { opencode: {} }, models: catalogModels },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        // probe, free-a 429, availability refresh probe, free-b answer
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
      proxyWireModels: ['free-a', 'free-b'],
      freeQuotaContains: '"*"',
      noSwitch: true,
    },
  },
};
