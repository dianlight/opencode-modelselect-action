'use strict';

// A plain 400 is the caller's malformed payload, not a dead model: another
// chain candidate cannot fix it, so the proxy keeps relaying the upstream
// error envelope untouched instead of turning it into a retryable
// modelselect error.
const now = Date.now();
module.exports = {
  id: 'plugin/auto-rosetta-upstream-400-passthrough',
  component: 'plugin',
  title: 'auto-rosetta relays a plain upstream 400 untouched',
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
        status: 400,
        response: JSON.stringify({ error: { message: 'invalid request: bad input', type: 'invalid_request_error' } }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 400,
      proxyResponseContains: 'upstream_error',
    },
  },
};
