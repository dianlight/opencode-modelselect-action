'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const CONCRETE = { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' };
const now = Date.now();

module.exports = {
  id: 'plugin/failsoft-restore-on-success',
  component: 'plugin',
  title: 'successful landed fail-soft turn restores virtual anchor on next prompt boundary',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          },
          endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'muse-spark-1.3-contributor-free', canonical: 'muse-spark-1.3-contributor-free', blended_cost: 0, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      },
    },
    // No failure recorded; next prompt arrives on the landed concrete model.
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: CONCRETE, messages: [] } },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 2,
      switchTarget: VIRTUAL,
      contextModel: CONCRETE,
      statusSourceContains: '+auto-return',
    },
  },
};
