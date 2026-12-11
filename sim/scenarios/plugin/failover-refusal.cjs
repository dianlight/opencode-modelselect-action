'use strict';

const now = Date.now();

// A content-filter refusal is a per-model policy answer, not quota: the
// failover retries on the next chain candidate, reports the refusal cause,
// and must not latch the refusing model as quota-dead for hours.
module.exports = {
  id: 'plugin/failover-refusal',
  component: 'plugin',
  title: 'a content-filter refusal fails over with cause refusal and no latch',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: {
              go: 'opencode-go/paid-a',
              free: 'opencode/free-a',
              ranked: [
                { model: 'opencode/free-a', score: 95 },
                { model: 'opencode-go/paid-a', score: 90 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', canonical: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'retry',
      with: {
        sessionID: 'runtime-1',
        model: { providerID: 'opencode', id: 'free-a' },
        error: {
          type: 'content_filter',
          message: 'request refused: flagged by content policy',
          status: 403,
        },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/free-a (refusal)',
      syntheticTextNot: 'free quota latched',
    },
  },
};
