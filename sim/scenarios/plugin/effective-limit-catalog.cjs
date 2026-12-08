'use strict';

/**
 * Without a gateway model list entry, the effective limit of the concrete
 * model behind the alias comes from the local catalog, and the status row
 * still carries the alias identity as the pick (`status.model`).
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/effective-limit-catalog',
  component: 'plugin',
  title: 'effective limit falls back to the local catalog for the concrete model',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            {
              provider: 'opencode',
              id: 'muse-spark-1.3-contributor-free',
              canonical: 'muse-spark-1-3',
              blended_cost: 0,
              context: 200000,
              output: 64000,
            },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
  ],
  expect: {
    plugin: {
      statusLimitsContains: ['"source":"catalog"', '"context":200000', '"output":64000'],
    },
  },
};
