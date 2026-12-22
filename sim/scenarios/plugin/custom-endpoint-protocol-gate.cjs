'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };
const now = Date.now();

module.exports = {
  id: 'plugin/custom-endpoint-protocol-gate',
  component: 'plugin',
  title: 'custom route resolves by wire protocol: chat is translatable by Rosetta, decisions is excluded from the chain',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          // `custom` is the route label; `protocol` is the wire contract.
          endpoints: {
            'openrouter/custom-dec': 'custom',
            'openrouter/custom-chat': 'custom',
          },
          protocol: {
            'openrouter/custom-dec': 'decisions',
            'openrouter/custom-chat': 'chat',
          },
          'task-types': {
            code: {
              go: 'openrouter/custom-dec',
              free: 'openrouter/custom-dec',
              ranked: [
                { model: 'custom-dec', score: 99 },
                { model: 'custom-chat', score: 90 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: {
          schema_version: 2,
          'task-types-v2': {
            code: { model: 'custom-dec', models: ['custom-dec', 'custom-chat'], score: 99 },
          },
        },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'custom-dec': {
              id: 'custom-dec',
              score: 99,
              variants: [{ provider: 'openrouter', model: 'custom-dec', free: true, cost: 0, protocol: 'decisions' }],
            },
            'custom-chat': {
              id: 'custom-chat',
              score: 90,
              variants: [{ provider: 'openrouter', model: 'custom-chat', free: true, cost: 0, protocol: 'chat' }],
            },
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'code', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'fix the bug' } },
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
  ],
  expect: {
    plugin: {
      headers: {
        'x-modelselect-model': 'custom-chat',
        'x-modelselect-provider': 'openrouter',
        'x-modelselect-virtual': 'auto-rosetta',
      },
      noSwitch: true,
    },
  },
};
