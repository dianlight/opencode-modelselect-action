'use strict';

const now = Date.now();

// A status-less stream error is all the retry hook sees after the proxy hid
// the upstream 429. The fresh per-model latch still carries the real cause,
// so the report must say rate-limited, not provider.invalid-output.
module.exports = {
  id: 'plugin/failover-reason-from-latch',
  component: 'plugin',
  title: 'a generic retry error reports the fresh latch cause (rate-limited)',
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
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          'opencode/free-a': {
            at: now,
            until: now + 60 * 60 * 1000,
            kind: 'rate-limit',
            detail: 'stateless auto-rosetta 429',
            updatedAt: now,
          },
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
        error: { type: 'provider.invalid-output', message: 'OpenAI Chat stream ended without finish_reason' },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/free-a (rate-limited)',
      syntheticTextNot: 'error:provider.invalid-output',
    },
  },
};
