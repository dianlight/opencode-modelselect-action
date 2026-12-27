'use strict';
// A chat-shaped body carrying a message reasoning field (reasoning_content)
// is no longer a translation failure for a messages target: the non-chat
// targets drop the raw reasoning instead of rejecting the whole request.
const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

module.exports = {
  id: 'plugin/auto-rosetta-reasoning-dropped',
  component: 'plugin',
  title: 'auto-rosetta drops a chat message reasoning field for a messages target',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        upstreamPath: '/v1/messages',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'messages',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: {
          model: 'auto-rosetta',
          messages: [
            { role: 'user', content: 'hi' },
            { role: 'assistant', reasoning_content: 'think', content: 'prev' },
          ],
          stream: true,
        },
        response:
          ev('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }) +
          ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
          ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }) +
          ev('content_block_stop', { type: 'content_block_stop', index: 0 }) +
          ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }) +
          ev('message_stop', { type: 'message_stop' }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/messages',
      proxyFetchCount: 1,
      proxyResponseContains: '"finish_reason":"stop"',
    },
  },
};
