'use strict';

const now = Date.now();

// OpenCode 2.5.1 explicit content-filter finish with NO refusal evidence text
// (evidence unavailable/omitted): the finish alone classifies as refusal, the
// failover retries on the next candidate, nothing latches, and the session
// status records refusalSource=explicit.
module.exports = {
  id: 'plugin/failover-refusal-explicit-omitted-evidence',
  component: 'plugin',
  title: 'a 2.5.1 content-filter finish without evidence fails over as explicit refusal, no latch',
  appVersion: '2.5.1',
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
        error: { finish_reason: 'content_filter', status: 403 },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/free-a (refusal)',
      statusRefusalSourceContains: 'explicit',
      freeQuotaNotContains: 'opencode/free-a',
    },
  },
};
