'use strict';

module.exports = {
  id: 'plugin/auto-rosetta-missing-input',
  component: 'plugin',
  title: 'auto-rosetta translates instructions-only Responses requests without input',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/messages',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'messages',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', instructions: 'be nice', stream: false },
        response: JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'hello' }], model: 'b', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/messages',
      proxyWireModel: 'b',
      proxyResponseContains: '"object":"response"',
    },
  },
};
