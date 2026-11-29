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
  id: 'plugin/auto-small-stateless-failover',
  component: 'plugin',
  title: 'auto-small retries the rest of the small-model chain inside a stateless call',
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
        // The first and third replies feed the plugin's live-inventory
        // probes; the second and fourth are the two proxy forwards.
        responses: [
          { status: 200, response: '{}' },
          {
            status: 429,
            response: JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }),
          },
          { status: 200, response: '{}' },
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 2,
      proxyWireModels: ['dead-free', 'live-free'],
      virtualModelsInclude: 'auto-small',
      noSwitch: true,
    },
  },
};
