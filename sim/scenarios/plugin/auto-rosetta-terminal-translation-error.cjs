'use strict';

const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-terminal-translation-error',
  component: 'plugin',
  title: 'exhausted stateless auto-rosetta translation returns an explicit terminal error',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/chat-a',
              free_ranked: [
                { model: 'opencode/chat-a', score: 100, blended_cost: 0 },
              ],
              go_ranked: [{ model: 'opencode-go/small-go', score: 1, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': { 'small-model': { model: 'chat-a', models: ['chat-a'] } } },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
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
        body: {
          model: 'auto-rosetta',
          input: [{ role: 'user', content: [{ type: 'input_text', text: 'keep me' }, { type: 'mystery_part', payload: 'x' }] }],
          stream: false,
        },
        response: '{}',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 502,
      proxyFetchCount: 0,
      proxyResponseContains: 'ROSETTA_UNSUPPORTED_FEATURE',
    },
  },
};
