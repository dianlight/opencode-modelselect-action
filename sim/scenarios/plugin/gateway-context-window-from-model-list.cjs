'use strict';

/**
 * The gateway model list publishes `context_length` and
 * `max_completion_tokens`. The effective-limit budget uses those gateway
 * values before the local catalog's 200k/32k row, and the same values feed
 * the runtime inventory snapshot + virtual anchor window.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/gateway-context-window-from-model-list',
  component: 'plugin',
  title: 'gateway context_length and max_completion_tokens drive the effective limit budget',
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
              output: 32000,
            },
          ],
        },
      },
    },
  },
  features: {
    ctxModels: [
      {
        providerID: 'opencode',
        id: 'muse-spark-1.3-contributor-free',
        enabled: true,
        context_length: 1000000,
        max_completion_tokens: 64000,
      },
    ],
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
  ],
  expect: {
    plugin: {
      statusLimitsContains: ['"source":"gateway"', '"context":1000000', '"output":64000'],
      runtimeInventoryContains: '"output":64000',
    },
  },
};
