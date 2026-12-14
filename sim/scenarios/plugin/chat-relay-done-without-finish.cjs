'use strict';

// A chat SSE stream that ends with [DONE] but never carried a finish_reason is
// truncated, not healthy: the host's Chat decoder raises its own "ended
// without finish_reason" when it sees [DONE]. The proxy must not relay the
// bare [DONE] as a terminal event; it replaces it with the explicit
// protocol-shaped error so the host sees a named failure instead of guessing.
module.exports = {
  id: 'plugin/chat-relay-done-without-finish',
  component: 'plugin',
  title: 'a chat stream ending in [DONE] without finish_reason is reported as truncated',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-free-first',
        },
        body: { model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }], stream: true },
        response:
          'data: ' +
          JSON.stringify({
            id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }],
          }) +
          '\n\ndata: [DONE]\n\n',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyResponseContains: 'upstream stream ended without a terminal event',
    },
  },
};
