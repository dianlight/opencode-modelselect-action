'use strict';

// An aux/warming caller can send a chat-shaped body on the chat wire path even
// though auto-rosetta is Responses-facing. Translating that body as Responses
// dropped its `messages` prompt and produced an empty upstream request; the
// source shape is now honored and the prompt is kept.
module.exports = {
  id: 'plugin/auto-rosetta-chat-source-preserved',
  component: 'plugin',
  title: 'auto-rosetta keeps an already-chat-shaped prompt',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'content-type': 'application/json',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', messages: [{ role: 'user', content: 'keep me' }], stream: false },
        response: JSON.stringify({
          id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'b',
          choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/chat/completions',
      proxyFetchCount: 1,
      proxyResponseContains: '"object":"response"',
    },
  },
};
