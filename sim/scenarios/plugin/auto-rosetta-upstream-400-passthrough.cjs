'use strict';

// An unclassified upstream 400 is no longer treated as a terminal
// caller-payload error: it fails over to the next chain candidate (no latch)
// and is reported clearly, surfacing the real 400 only when the chain is
// exhausted. (Previously it was relayed untouched.)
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
      proxyStatus: 503,
      proxyResponseContains: 'modelselect_upstream_retry',
    },
  },
};
