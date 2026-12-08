'use strict';

/**
 * The status row of a pick keeps the alias identity but records the
 * EFFECTIVE limit of the concrete model behind it, and the gateway model
 * list answers before the local catalog (core/catalog.js effectiveLimit).
 * The runtime inventory snapshot carries context 400k while the catalog row
 * for the same canonical model carries 200k: gateway must win.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/effective-limit-gateway-first',
  component: 'plugin',
  title: 'effective limit prefers the gateway model list over the local catalog',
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
            },
          ],
        },
      },
      '.opencode/.modelselect-cache/runtime-inventory.json': {
        fetchedAt: now,
        models: [
          { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free', enabled: true, context: 400000 },
        ],
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
  ],
  expect: {
    plugin: {
      statusLimitsContains: ['"source":"gateway"', '"context":400000'],
    },
  },
};
