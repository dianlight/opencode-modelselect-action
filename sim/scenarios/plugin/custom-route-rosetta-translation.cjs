'use strict';

// On the Console partner route (`/inference/custom/<conn_id>`), a declared
// translatable protocol (chat) drives Translation to the partner's native
// wire path instead of blindly passing a Responses body through.
module.exports = {
  id: 'plugin/custom-route-rosetta-translation',
  component: 'plugin',
  title: 'custom route with declared chat protocol translates Responses to chat completions',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'freemodel/gpt-6-astra', free: 'freemodel/gpt-6-astra' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  features: {
    providers: {
      freemodel: { baseURL: 'https://example.test/freemodel/v1', headers: {} },
    },
  },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/inference/custom/conn_partner/chat/completions',
        headers: {
          'content-type': 'application/json',
          'x-modelselect-provider': 'freemodel',
          'x-modelselect-model': 'gpt-6-astra',
          'x-modelselect-endpoint': 'custom',
          'x-modelselect-endpoint-path': '/inference/custom/conn_partner',
          'x-modelselect-protocol': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false },
        response: JSON.stringify({
          id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'gpt-6-astra',
          choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/inference/custom/conn_partner/chat/completions',
      proxyWireModel: 'gpt-6-astra',
      proxyResponseContains: '"object":"response"',
    },
  },
};
