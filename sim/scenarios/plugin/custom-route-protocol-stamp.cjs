'use strict';

// `custom` is a Console partner route, not a wire protocol. A partner with
// `protocol: chat` must be admitted to auto-rosetta and stamped with both the
// route path and the declared protocol, never rejected by the http.request
// guard as `unsupported target custom`.
const now = Date.now();

module.exports = {
  id: 'plugin/custom-route-protocol-stamp',
  component: 'plugin',
  title: 'auto-rosetta stamps route and declared protocol for a custom-route chat partner',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          endpoints: { 'freemodel/gpt-6-astra': 'custom' },
          protocol: { 'freemodel/gpt-6-astra': 'chat' },
          endpoint_paths: { 'freemodel/gpt-6-astra': '/inference/custom/conn_partner' },
          'task-types': {
            code: {
              go: 'freemodel/gpt-6-astra',
              free: 'freemodel/gpt-6-astra',
              ranked: [{ model: 'gpt-6-astra', score: 99 }],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: {
          schema_version: 2,
          'task-types-v2': {
            code: { model: 'gpt-6-astra', models: ['gpt-6-astra'], score: 99 },
          },
        },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'gpt-6-astra': {
              id: 'gpt-6-astra',
              score: 99,
              variants: [{ provider: 'freemodel', model: 'gpt-6-astra', free: true, cost: 0, protocol: 'chat' }],
            },
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'code', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: { providerID: 'modelselect', id: 'auto-rosetta' }, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'fix the bug' } },
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: { providerID: 'modelselect', id: 'auto-rosetta' }, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
  ],
  expect: {
    plugin: {
      headers: {
        'x-modelselect-provider': 'freemodel',
        'x-modelselect-model': 'gpt-6-astra',
        'x-modelselect-endpoint': 'custom',
        'x-modelselect-endpoint-path': '/inference/custom/conn_partner',
        'x-modelselect-protocol': 'chat',
        'x-modelselect-virtual': 'auto-rosetta',
      },
      requestBodyModel: 'gpt-6-astra',
      syntheticNotContains: 'unsupported target custom',
      noSwitch: true,
    },
  },
};
