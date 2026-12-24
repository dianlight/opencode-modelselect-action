'use strict';

// The stateless fair share is divided over fresh (primary) candidates only,
// with a 5 s per-attempt floor capped by the 60 s attempt ceiling. Step 1
// exercises the floor (18 s / 4 = 4.5 s -> 5 s) on slow-1; step 2 exercises
// the fresh-only denominator (18 s / 3 = 6 s, not 18 s / 4 = 4.5 s) on
// slow-2; step 3 gives fresh-1 18 s / 2 = 9 s so its 7 s reply succeeds
// where an all-candidate denominator (5 s floored) would have aborted it.
const now = Date.now();
const chain = [
  { model: 'opencode/slow-1', score: 99, blended_cost: 0 },
  { model: 'opencode/slow-2', score: 98, blended_cost: 0 },
  { model: 'opencode/fresh-1', score: 97, blended_cost: 0 },
  { model: 'opencode/fresh-2', score: 96, blended_cost: 0 },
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
  id: 'plugin/proxy-slow-ref-budget-floor',
  component: 'plugin',
  title: 'fresh-only fair share and 5 s attempt floor let healthy candidates answer',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode/fresh-1',
              free: 'opencode/slow-1',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode/fresh-1', score: 90, blended_cost: 0 }],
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
    proxyAttemptTimeoutMs: 9000,
    proxyWalkDeadlineMs: 18000,
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 12000,
        // slow-1 aborts at the 5 s floor; the remaining three candidates
        // answer 503 quickly.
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
        delayUpstreamMs: 12000,
        // slow-1 is deferred, so slow-2 leads at 18 s / 3 = 6 s and aborts;
        // fresh-1 and fresh-2 return 503 quickly and the deferred slow-1
        // follows once the primary pass is exhausted.
        responses: [{ status: 503, response: unavailable }],
      },
    },
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 7000,
        // Both slow refs are deferred; fresh-1 gets 18 s / 2 = 9 s and its
        // 7 s reply is relayed.
        responses: [{ status: 200, response: JSON.stringify({ ok: true }) }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyResponseContains: '"ok":true',
      proxyWireModels: ['fresh-1'],
      proxyWireModelsAll: [
        'slow-1', 'slow-2', 'fresh-1', 'fresh-2',
        'slow-2', 'fresh-1', 'fresh-2', 'slow-1',
        'fresh-1',
      ],
    },
  },
};
