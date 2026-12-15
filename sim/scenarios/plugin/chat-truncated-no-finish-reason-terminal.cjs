'use strict';

// A chat stream with one delta and a bare [DONE] has no finish_reason. The
// proxy's truncation error must be terminal for an OpenAI Chat decoder: an
// error envelope alone is ignored, so the host reports its own
// "stream ended without finish_reason" as if the answer were truncated by us.
module.exports = {
  id: 'plugin/chat-truncated-no-finish-reason-terminal',
  component: 'plugin',
  title: 'a truncated chat stream ends with a finish_reason the host decoder can see',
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
            id: 'c1',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'm',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }],
          }) +
          '\n\ndata: [DONE]\n\n',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyResponseContains: '"finish_reason":"error"',
    },
  },
};
