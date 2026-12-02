'use strict';

const now = Date.now();
module.exports = {
  id: 'plugin/auto-rosetta-unsupported-failover',
  component: 'plugin',
  title: 'auto-rosetta stateless skips unsupported translation targets and uses next candidate',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          endpoints: { 'sys-a': 'systemone' },
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/sys-a',
              free_ranked: [
                { model: 'opencode/sys-a', score: 100, blended_cost: 0 },
                { model: 'opencode/chat-a', score: 90, blended_cost: 0 },
              ],
              go_ranked: [{ model: 'opencode-go/small-go', score: 1, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: {
          schema_version: 2,
          'task-types-v2': { 'small-model': { model: 'sys-a', models: ['sys-a', 'chat-a'] } },
        },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'sys-a': { id: 'sys-a', variants: [{ provider: 'opencode', model: 'sys-a', free: true, cost: 0, context: 200000, media_in: ['text'] }] },
            'chat-a': { id: 'chat-a', variants: [{ provider: 'opencode', model: 'chat-a', free: true, cost: 0, context: 200000, media_in: ['text'] }] },
          },
        },
      },
    },
  },
  options: { tier: 'auto', taskType: 'review', autoPreference: 'free-first', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/chat/completions',
        headers: { 'content-type': 'application/json' },
        body: { model: 'auto-rosetta', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false },
        response: JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'chat-a', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyWireModel: 'chat-a',
      proxyResponseContains: '"object":"response"',
    },
  },
};
