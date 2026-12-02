'use strict';

module.exports = {
  id: 'plugin/auto-rosetta-legacy-anchor-passthrough',
  component: 'plugin',
  title: 'legacy virtual anchors keep existing passthrough transport (no translation)',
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
        path: '/v1/chat/completions',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-free-first',
        },
        body: { model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }] },
        response: JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: '/chat/completions',
      proxyWireModel: 'b',
      proxyResponseContains: '"object":"chat.completion"',
    },
  },
};
