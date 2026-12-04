'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode/dead-free', score: 99, blended_cost: 0 },
  { model: 'opencode/live-free', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row, i) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
  score: row.score - i,
}));

module.exports = {
  id: 'plugin/stateless-catalog-miss-no-latch',
  component: 'plugin',
  title: 'a stateless catalog miss retries the chain without a quota-refresh probe or latch',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/dead-free',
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
        // Reply 0 feeds the startup inventory probe. Reply 1 is the first
        // proxy forward (catalog miss). Reply 2 must be the second proxy
        // forward: a latch would insert an availability refresh here and
        // leave the caller with reply 3 instead.
        responses: [
          { status: 200, response: '{}' },
          {
            status: 404,
            response: JSON.stringify({ error: { message: 'Model unavailable: opencode/dead-free' } }),
          },
          { status: 200, response: JSON.stringify({ ok: true }) },
          { status: 200, response: '{}' },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 2,
      proxyWireModels: ['dead-free', 'live-free'],
      proxyResponseContains: '"ok":true',
      noSwitch: true,
    },
  },
};
