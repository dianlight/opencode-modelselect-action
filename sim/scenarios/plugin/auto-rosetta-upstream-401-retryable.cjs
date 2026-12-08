'use strict';

// auto-rosetta on a stamped/session request: a concrete upstream auth
// rejection (401, e.g. "Model access is disabled" for one model) is a model
// failure, not a session failure. The proxy must not relay the provider error
// to OpenCode: it latches the concrete model and returns a retryable
// modelselect error (503 `modelselect_upstream_retry`) so modelselect's retry
// hook drives chain failover.
const now = Date.now();
module.exports = {
  id: 'plugin/auto-rosetta-upstream-401-retryable',
  component: 'plugin',
  title: 'auto-rosetta turns an upstream 401 into a retryable modelselect error',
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
        status: 401,
        response: JSON.stringify({ error: { message: 'Model access is disabled', type: 'authentication' } }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyResponseContains: 'modelselect_upstream_retry',
      freeQuotaContains: 'opencode/free-a',
    },
  },
};
