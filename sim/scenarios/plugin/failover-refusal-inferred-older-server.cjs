'use strict';

const now = Date.now();

// Below the 2.5.1 floor there is no explicit result: the inferred indicators
// remain the compatibility fallback. The failover retries without latching and
// the session status records refusalSource=inferred.
module.exports = {
  id: 'plugin/failover-refusal-inferred-older-server',
  component: 'plugin',
  title: 'a pre-2.5.1 refusal fails over as inferred refusal, no latch',
  appVersion: '2.4.4',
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
      statusRefusalSourceContains: 'inferred',
      freeQuotaNotContains: 'opencode/free-a',
    },
  },
};
