'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const FAILED = { providerID: 'opencode', id: 'claude-haiku-5-5' };
const now = Date.now();

module.exports = {
  id: 'plugin/fallback-after-full-chain-exhaustion',
  component: 'plugin',
  title: 'fallbackModel runs only after full chain exhaustion and full report, and unavailable fallback is not retried',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { code: { go: 'opencode/claude-haiku-5-5', free: 'opencode/claude-haiku-5-5', ranked: [{ model: 'opencode/claude-haiku-5-5', score: 90 }], go_ranked: [{ model: 'opencode/claude-haiku-5-5', score: 90 }] } } },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': { code: { model: 'claude-haiku-5-5', score: 90 } } },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: { schema_version: 2, models: { 'claude-haiku-5-5': { id: 'claude-haiku-5-5', score: 90, variants: [{ provider: 'opencode', model: 'claude-haiku-5-5', free: false, cost: 0.2 }] } } },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { models: [
          { provider: 'opencode', id: 'claude-haiku-5-5', canonical: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
          { provider: 'opencode', id: 'fallback-model', canonical: 'fallback-model', blended_cost: 0.1, context: 200000 },
        ] },
      },
    },
  },
  options: { tier: 'go', taskType: 'code', fallbackModel: 'opencode/fallback-model' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'retry', with: { sessionID: 's1', model: FAILED, error: new Error('Model unavailable: opencode/claude-haiku-5-5'), attempt: 1, decision: { retry: false } } },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/claude-haiku-5-5 (catalog-miss); using opencode/fallback-model',
    },
  },
};
