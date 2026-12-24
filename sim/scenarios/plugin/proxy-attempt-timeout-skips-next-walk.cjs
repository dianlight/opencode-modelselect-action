'use strict';

// A candidate killed by the attempt timeout is hung, not transient: for two
// minutes it is excluded from the primary walk and deferred behind fresh
// candidates, so the next stateless call must not start on it again and burn
// the host budget the same way. The first call times out on slow-1; the second
// call must therefore forward to slow-2 first (which hangs here) and then
// live, never slow-1.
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
  id: 'plugin/proxy-attempt-timeout-skips-next-walk',
  component: 'plugin',
  title: 'a timed-out stateless candidate is excluded from the primary walk on the next call',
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
    proxyWalkDeadlineMs: 60000,
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // Reply 0: startup inventory probe. The hung forward consumes no
        // reply (it aborts before one is selected); the two later candidates
        // fail with a plain 503, so no sticky success is recorded.
        responses: [
          { status: 200, response: '{}' },
          { status: 503, response: unavailable },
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
        // No probe this time (availability is cached). slow-1 is remembered
        // as hung, so the hung forward is slow-2 and live answers next.
        responses: [{ status: 200, response: JSON.stringify({ ok: true }) }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyResponseContains: '"ok":true',
      proxyWireModels: ['slow-2', 'live'],
    },
  },
};
