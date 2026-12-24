'use strict';

// A candidate abandoned by the attempt timeout is excluded from the primary
// walk for two minutes and deferred behind fresh candidates. When the walk
// deadline is exhausted before the primary pass finishes, the deferred tail
// (and any later fresh candidate) is not walked at all.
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
  id: 'plugin/proxy-slow-ref-exclusion',
  component: 'plugin',
  title: 'recently slow refs stay out of the primary walk and are not reached on deadline exhaustion',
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
    verbose: true,
    proxyAttemptTimeoutMs: 80,
    proxyWalkDeadlineMs: 90,
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // Reply 0 is the startup inventory probe; the hung slow-1 forward
        // consumes no reply and the deadline breaks the walk right after it.
        responses: [
          { status: 200, response: '{}' },
          { status: 503, response: unavailable },
        ],
      },
    },
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // slow-1 is in the deferred tail, so slow-2 is the first primary
        // forward; it hangs, the deadline breaks, and neither live nor the
        // deferred tail is walked.
        responses: [{ status: 503, response: unavailable }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 502,
      proxyWireModels: ['slow-2'],
      proxyWireModelsAll: ['slow-1', 'slow-2'],
    },
  },
};
