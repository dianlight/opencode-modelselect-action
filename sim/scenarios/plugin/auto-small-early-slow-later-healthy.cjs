'use strict';

// An early hung candidate must not consume the whole Small Model walk budget:
// the remaining deadline is shared over the candidates still untried, so a
// healthy later entry still gets a chance inside the same request.
const now = Date.now();
const chain = [
  { model: 'opencode/slow-1', score: 99, blended_cost: 0 },
  { model: 'opencode/slow-2', score: 98, blended_cost: 0 },
  { model: 'opencode/live', score: 97, blended_cost: 0 },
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
  id: 'plugin/auto-small-early-slow-later-healthy',
  component: 'plugin',
  title: 'auto-small reaches a healthy later candidate after an early hang',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode/live',
              free: 'opencode/slow-1',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode/live', score: 90, blended_cost: 0 }],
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
  options: {
    tier: 'free',
    taskType: 'review',
    proxyAttemptTimeoutMs: 80,
    proxyWalkDeadlineMs: 250,
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // Reply 0 is the startup inventory probe. The hung forward consumes
        // no reply; slow-2 fails plainly and live answers.
        responses: [
          { status: 200, response: '{}' },
          { status: 503, response: unavailable },
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyWireModels: ['slow-1', 'slow-2', 'live'],
      proxyResponseContains: '"ok":true',
      noSwitch: true,
    },
  },
};
