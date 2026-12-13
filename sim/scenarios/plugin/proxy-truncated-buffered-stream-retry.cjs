'use strict';

/**
 * A buffered stateless upstream that answers 200 with an SSE stream that ends
 * without a terminal event (no finish reason, no [DONE]) is a truncated
 * answer, not a success. The proxy must classify it invalid-output, move to
 * the next chain candidate in the same request and never relay the partial
 * stream as the answer; and a truncated stream says nothing about quota, so
 * nothing is latched.
 */

const now = Date.now();
const chain = [
  { model: 'opencode/truncating-free', score: 99, blended_cost: 0 },
  { model: 'opencode/complete-free', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row, i) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
  score: row.score - i,
}));

// One delta, finish_reason null, then the stream just ends.
const truncated = 'data: {"choices":[{"index":0,"delta":{"content":"par"},"finish_reason":null}]}\n\n';

module.exports = {
  id: 'plugin/proxy-truncated-buffered-stream-retry',
  component: 'plugin',
  title: 'a truncated buffered SSE answer retries the next candidate without latching',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/truncating-free',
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
        // Reply 0 feeds the startup live-inventory probe; reply 1 is the
        // truncated forward; reply 2 is the next candidate answering.
        responses: [
          { status: 200, response: '{}' },
          { status: 200, response: truncated },
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 2,
      proxyWireModels: ['truncating-free', 'complete-free'],
      proxyResponseContains: '"ok":true',
      freeQuotaNotContains: 'truncating-free',
      noSwitch: true,
    },
  },
};
