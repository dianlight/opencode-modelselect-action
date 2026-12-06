'use strict';

/**
 * The in-process `ctx.model.list()` inventory (used when the HTTP /api/model
 * probe cannot authenticate) reports console-prefixed runtime ids
 * (`console-openrouter`); the chain rows carry the catalog slug
 * (`openrouter`). The gate must canonicalize both sides: the openrouter row
 * stays selectable and the written runtime-inventory.json snapshot carries
 * canonical ids only.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/console-inventory-canonical-gate',
  component: 'plugin',
  title: 'ctx inventory with console-prefixed ids still gates on catalog-slugged rows',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { code: { go: 'opencode-go/qwen3.8-flash', free: 'opencode/hy4-flash-free' } } },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': { code: { model: 'qwen3-8-flash', score: 86, think: 'medium' } } },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'qwen3-8-flash': {
              id: 'qwen3-8-flash',
              score: 86,
              variants: [
                { provider: 'opencode', model: 'qwen3.8-flash', free: false, cost: 0.3 },
                { provider: 'openrouter', model: 'qwen3.8-flash', free: false, cost: 0.2 },
              ],
            },
          },
        },
      },
      // Deliberately NO runtime-inventory.json seed: the HTTP probe fails in
      // the sandbox, so only the in-process ctx source can feed the gate.
    },
  },
  features: {
    providers: {
      'console-openrouter': {
        baseURL: 'https://example.test/console-openrouter/v1',
        headers: { 'x-org-id': 'org-1' },
        models: ['qwen3.8-flash'],
      },
    },
    ctxModels: [
      { providerID: 'opencode', id: 'hy4-flash-free', enabled: true },
      { providerID: 'console-openrouter', id: 'qwen3.8-flash', enabled: true },
    ],
  },
  options: { tier: 'go', taskType: 'code', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'http.request', with: { sessionID: 's1', model: VIRTUAL, requestBody: '' } },
  ],
  expect: {
    plugin: {
      // The row survives the gate despite the runtime reporting its id
      // under the console-prefixed provider.
      headers: { 'x-modelselect-provider': 'openrouter', 'x-modelselect-model': 'qwen3.8-flash' },
      noSwitch: true,
      // The snapshot written from ctx carries canonical ids only.
      runtimeInventoryContains: '"providerID":"openrouter"',
      runtimeInventoryNotContains: 'console-openrouter',
    },
  },
};
