'use strict';

// auto-rosetta `block429` (stamped/session rosetta, NOT stateless): a concrete
// upstream usage-limit (429) is NOT forwarded to the host as provider.quota/429.
// Managed inside the proxy (latch concrete + notify); a retryable modelselect
// error (503 `modelselect_upstream_quota`, not `upstream_error`) is returned
// so modelselect's retry hook drives chain failover.
const now = Date.now();
module.exports = {
  id: 'plugin/auto-rosetta-block429',
  component: 'plugin',
  title: 'auto-rosetta blocks upstream 429 forward; manages usage-limit inside proxy',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/paid-a', free: 'opencode/free-a' } } },
      },
    },
  },
  options: { tier: 'auto', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'content-type': 'application/json',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'free-a',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false },
        status: 429,
        response: JSON.stringify({ error: { message: 'Free usage limit reached', type: 'rate_limit' } }),
      },
    },
  ],
  expect: { plugin: { proxyStatus: 503, proxyResponseContains: 'modelselect_upstream_quota' } },
};
