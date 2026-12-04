'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/catalog-miss-retry-per-prompt',
  component: 'plugin',
  title: 'a new prompt clears the catalog-miss retry arm so a fresh miss retries again',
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
              name: 'Qwen3.8 Flash',
              score: 86,
              variants: [
                { provider: 'opencode', model: 'qwen3.8-flash', free: false, cost: 0.23 },
                { provider: 'opencode-go', model: 'qwen3.8-flash', free: false, cost: 0.23 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/runtime-inventory.json': {
        fetchedAt: now,
        models: [
          { providerID: 'opencode', id: 'hy4-flash-free', enabled: true },
          { providerID: 'opencode-go', id: 'qwen3.8-flash', enabled: true },
        ],
      },
    },
  },
  options: { tier: 'go', taskType: 'code', verbose: true, announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        error: { _tag: 'ModelNotFoundError', providerID: 'opencode', modelID: 'qwen3.8-flash' },
      },
    },
    // New prompt = new episode: the catalog-miss arm set above must go, or it
    // would swallow this prompt's fresh miss below.
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'try the task again' } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        error: { _tag: 'ModelNotFoundError', providerID: 'opencode', modelID: 'qwen3.8-flash' },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      // Both misses retried: without the per-prompt arm clear the second
      // miss is swallowed by the first miss's still-armed window.
      decisionRetryCount: 2,
      catalogMissRef: 'opencode/qwen3.8-flash',
    },
  },
};
