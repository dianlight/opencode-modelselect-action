'use strict';

// A provider that never answers is cut off by the proxy's per-attempt
// timeout: the hung candidate is abandoned (its fetch aborted, no local
// retry scheduled) and the walk moves to the next candidate exactly once.
const now = Date.now();
const chain = [
  { model: 'opencode/slow-free', score: 99, blended_cost: 0 },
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
  id: 'plugin/proxy-attempt-timeout-no-retry',
  component: 'plugin',
  title: 'a hung provider is aborted by the attempt timeout and the walk advances once',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/slow-free',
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
  // Short attempt timeout so the hung reply is cut off quickly.
  options: { tier: 'free', taskType: 'review', proxyAttemptTimeoutMs: 80 },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        delayUpstreamMs: 5000,
        // The FIRST upstream forward hangs (aborted at the 80ms attempt
        // timeout); later replies fall back to the last entry, the answer.
        responses: [
          { status: 200, response: '{}' },
          { status: 200, response: 'data: {"choices":[{"delta":{"content":"live"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      // Exactly two forwards: the aborted attempt and the successful one.
      // No extra local retry of the hung candidate is scheduled.
      proxyFetchCount: 2,
      proxyWireModels: ['slow-free', 'live-free'],
      proxyResponseContains: 'live',
    },
  },
};
