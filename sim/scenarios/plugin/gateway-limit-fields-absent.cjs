'use strict';

/**
 * The gateway model list has an entry for the model but omits both
 * `context_length` and `max_completion_tokens`: the runtime falls through to
 * the labeled local catalog fallback instead of inventing a limit.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/gateway-limit-fields-absent',
  component: 'plugin',
  title: 'omitted gateway limit fields fall through to the labeled catalog fallback',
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
  features: {
    ctxModels: [
      { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free', enabled: true },
    ],
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
  ],
  expect: {
    plugin: {
      statusLimitsContains: ['"source":"catalog"', '"context":200000', '"output":64000'],
      statusLimitsNotContains: '"source":"gateway"',
    },
  },
};
