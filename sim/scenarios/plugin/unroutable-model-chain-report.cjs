'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const CONCRETE = { providerID: 'opencode', id: 'claude-haiku-5-5' };
const NEXT = { providerID: 'opencode', id: 'free-model' };
const now = Date.now();

module.exports = {
  id: 'plugin/unroutable-model-chain-report',
  component: 'plugin',
  title: 'opencode/claude-haiku-5-5 unavailable without runtime inventory advances and reports blocked refs and untried candidates separately',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'ui-testing': {
              go: 'opencode/claude-haiku-5-5',
              free: 'opencode/free-model',
              ranked: [
                { model: 'claude-haiku-5-5', score: 91.4 },
                { model: 'opencode/free-model', score: 80 },
              ],
              go_ranked: [
                { model: 'opencode/claude-haiku-5-5', score: 91.4 },
                { model: 'opencode-go/claude-haiku-5-5', score: 91 },
                { model: 'opencode/free-model', score: 80 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': { 'ui-testing': { models: ['claude-haiku-5-5', 'free-model'], model: 'claude-haiku-5-5', score: 91.4 } } },
      },
      '.opencode/.modelselect-cache/model-registry-v2-cache.json': {
        fetchedAt: now,
        registry: {
          schema_version: 2,
          models: {
            'claude-haiku-5-5': {
              id: 'claude-haiku-5-5',
              score: 91.4,
              variants: [
                { provider: 'opencode', model: 'claude-haiku-5-5', free: false, cost: 0.2 },
                { provider: 'opencode-go', model: 'claude-haiku-5-5', free: false, cost: 0.2 },
              ],
            },
            'free-model': {
              id: 'free-model',
              score: 80,
              variants: [{ provider: 'opencode', model: 'free-model', free: true, cost: 0 }],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'claude-haiku-5-5', canonical: 'claude-haiku-5-5', blended_cost: 0.2, context: 1000000 },
            { provider: 'opencode-go', id: 'claude-haiku-5-5', canonical: 'claude-haiku-5-5', blended_cost: 0.2, context: 1000000 },
            { provider: 'opencode', id: 'free-model', canonical: 'free-model', blended_cost: 0, context: 200000 },
          ],
        },
      },
      // No runtime-inventory.json: static catalog entries are not proof of
      // runtime availability. The error itself must be recorded and skipped.
      '.opencode/.modelselect-cache/usage-limits.json': {
        fetchedAt: now,
        source: 'zen',
        go: { rolling: { percent: 100, limited: true }, weekly: { percent: 80, limited: false }, monthly: { percent: 41, limited: false } },
        budgets: [],
      },
    },
  },
  options: { tier: 'go', taskType: 'ui-testing', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'ui-testing', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: CONCRETE,
        error: new Error('Model unavailable: opencode/claude-haiku-5-5'),
        attempt: 1,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      catalogMissRef: 'opencode/claude-haiku-5-5',
      syntheticContains: `excluded 1: opencode/claude-haiku-5-5 (catalog-miss); using ${NEXT.providerID}/${NEXT.id}`,
      // The model now being used is not also listed as excluded, and a
      // `not in runtime inventory` reason is never invented for it.
      syntheticNotContains: 'not in runtime inventory',
    },
  },
};
