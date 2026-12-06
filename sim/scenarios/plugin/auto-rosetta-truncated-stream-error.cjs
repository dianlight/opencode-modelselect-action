'use strict';

// An upstream stream that ends without a terminal Responses event is a
// failure: the proxy appends an explicit `error` event instead of closing a
// 200 that looks like an empty successful answer.
module.exports = {
  id: 'plugin/auto-rosetta-truncated-stream-error',
  component: 'plugin',
  title: 'auto-rosetta reports a truncated translated stream',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: {
          model: 'auto-rosetta',
          input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }],
          stream: true,
        },
        response:
          'data: ' +
          JSON.stringify({
            id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }],
          }) +
          '\n\n',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyResponseContains: 'event: error',
    },
  },
};
