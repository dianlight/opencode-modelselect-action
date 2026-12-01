'use strict';

// Regression: a stateless `auto-small` caller dispatches on the provider's
// default `chat/completions` wire protocol. When the ranked small-model chain
// puts non-chat candidates first (Anthropic `messages`, OpenAI `responses`),
// the proxy must still reach a chat-speaking candidate instead of exhausting
// its attempts and returning "no route" (surfaced by OpenCode as HTTP 502).

const now = Date.now();
const ids = [
  'msg-a', 'msg-b', 'msg-c', 'msg-d', 'msg-e',
  'resp-a', 'resp-b', 'resp-c',
  'chat-a',
];
const models = {};
ids.forEach((id, i) => {
  models[id] = {
    id,
    name: id,
    score: 100 - i,
    variants: [
      {
        provider: 'opencode',
        model: id,
        free: true,
        cost: 0,
        context: 200000,
        media_in: ['text'],
      },
    ],
  };
});

module.exports = {
  id: 'plugin/auto-small-protocol-mismatch',
  component: 'plugin',
  title: 'auto-small skips non-chat chain candidates for a chat/completions caller',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          endpoints: {
            'msg-a': 'messages',
            'msg-b': 'messages',
            'msg-c': 'messages',
            'msg-d': 'messages',
            'msg-e': 'messages',
            'resp-a': 'responses',
            'resp-b': 'responses',
            'resp-c': 'responses',
          },
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/msg-a',
              free_ranked: ids.map((id) => ({ model: `opencode/${id}`, score: 100 - ids.indexOf(id), blended_cost: 0 })),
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
          'task-types-v2': {
            'small-model': { model: 'msg-a', models: ids },
          },
        },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: { schema_version: 2, models },
      },
    },
  },
  options: { tier: 'auto', taskType: 'review', autoPreference: 'free-first', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchContains: 'https://example.test/opencode/v1/chat/completions',
      proxyWireModel: 'chat-a',
      noSwitch: true,
    },
  },
};
