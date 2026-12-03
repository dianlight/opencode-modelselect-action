'use strict';

// Rosetta every-turn line: same sticky upstream announces with price + chain
// position on each turn (not just on switch).
const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };
const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-every-turn-line',
  component: 'plugin',
  title: 'auto-rosetta announces model + price + chain position every turn',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } }, endpoints: { 'chat-a': 'chat' } },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: {
          schema_version: 2,
          'task-types-v2': { review: { model: 'chat-a', models: ['chat-a'] } },
        },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'chat-a': {
              id: 'chat-a',
              variants: [
                { provider: 'opencode', model: 'chat-a', free: true, cost: 0 },
                { provider: 'opencode-go', model: 'chat-a', free: false, cost: 4 },
              ],
            },
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'first turn' } },
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'second turn' } },
  ],
  expect: {
    plugin: {
      promptTextContains: '$0/1M #1/2',
      noSwitch: true,
    },
  },
};
