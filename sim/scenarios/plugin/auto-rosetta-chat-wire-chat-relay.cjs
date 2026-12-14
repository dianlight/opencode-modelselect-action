'use strict';

// A chat-speaking host (aux/warming traffic on /v1/chat/completions) routed to
// a chat upstream must get a chat completion stream back. Converting the
// upstream chat stream to Responses events made the host's Chat decoder end
// every attempt as "OpenAI Chat stream ended without finish_reason".
module.exports = {
  id: 'plugin/auto-rosetta-chat-wire-chat-relay',
  component: 'plugin',
  title: 'auto-rosetta keeps a chat-wire request on chat completions',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', messages: [{ role: 'user', content: 'hi' }], stream: true },
        response:
          'data: ' +
          JSON.stringify({
            id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'hi' }, finish_reason: null }],
          }) +
          '\n\ndata: ' +
          JSON.stringify({
            id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }) +
          '\n\ndata: [DONE]\n\n',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/chat/completions',
      proxyFetchCount: 1,
      proxyResponseContains: '"finish_reason":"stop"',
    },
  },
};
