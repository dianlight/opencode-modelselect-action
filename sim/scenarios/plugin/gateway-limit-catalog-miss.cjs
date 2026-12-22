'use strict';

/**
 * With no gateway model-list entry for the virtual anchors, the runtime does
 * not invent the old 2M/128k virtual limits: the catalog-miss ledger records
 * the gap, and the effective limit falls through to the labeled local catalog
 * fallback (`source: "catalog"`).
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };
const now = Date.now();

module.exports = {
  id: 'plugin/gateway-limit-catalog-miss',
  component: 'plugin',
  title: 'a gateway catalog miss is recorded in the ledger instead of inventing virtual limits',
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
      catalogMissRef: 'modelselect/auto-rosetta',
      statusLimitsContains: ['"source":"catalog"', '"context":200000', '"output":64000'],
      statusLimitsNotContains: '"context":2000000',
    },
  },
};
