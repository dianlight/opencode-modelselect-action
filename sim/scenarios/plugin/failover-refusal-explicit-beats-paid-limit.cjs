'use strict';

const now = Date.now();

// Explicit beats paid-limit: a 2.5.1 content-filter finish arriving with
// quota/rate-limit wording in the same failure is a refusal, never a
// paid-limit/free-exhausted latch.
module.exports = {
  id: 'plugin/failover-refusal-explicit-beats-paid-limit',
  component: 'plugin',
  title: 'an explicit 2.5.1 refusal with quota wording stays refusal, no latch',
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
        error: {
          finish_reason: 'content_filter',
          message: 'rate limit exceeded: quota exhausted',
          status: 429,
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
      syntheticTextNot: 'rate-limited',
      statusRefusalSourceContains: 'explicit',
      freeQuotaNotContains: 'opencode/free-a',
    },
  },
};
