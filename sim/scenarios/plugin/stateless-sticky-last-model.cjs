'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode/m1-free', score: 99, blended_cost: 0 },
  { model: 'opencode/m2-free', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
}));
const down = JSON.stringify({ error: { message: 'Service Unavailable' } });

// Warming calls are stateless: after m1 fails and m2 answers, the next call
// must start from m2, and only a failure of m2 drops back to the chain start.
module.exports = {
  id: 'plugin/stateless-sticky-last-model',
  component: 'plugin',
  title: 'a stateless call starts from the last answering model and re-walks on its failure',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/m1-free',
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
        // probe, m1 down, m2 answers
        responses: [
          { status: 200, response: '{}' },
          { status: 503, response: down },
          { status: 200, response: JSON.stringify({ ok: 1 }) },
        ],
      },
    },
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        // sticky m2 answers: m1 is never asked again
        responses: [{ status: 200, response: JSON.stringify({ ok: 2 }) }],
      },
    },
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        // m2 now fails -> re-walk from the chain start, m1 answers
        responses: [
          { status: 503, response: down },
          { status: 200, response: JSON.stringify({ ok: 3 }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyWireModelsAll: ['m1-free', 'm2-free', 'm2-free', 'm2-free', 'm1-free'],
      noSwitch: true,
    },
  },
};
