'use strict';

const now = Date.now();

// The canary-session shape: Zen answers 400 provider.invalid-request with
// "[validation_error] Validation failed: input/5/output: must be string; …
// must match a schema in anyOf". That is a per-candidate request-shape
// rejection — the failover must retry on the next chain candidate and
// report the classified cause, never latch the model as quota-dead.
module.exports = {
  id: 'plugin/failover-invalid-request-validation',
  component: 'plugin',
  title: 'an upstream validation failure fails over with cause invalid-request and no latch',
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
          type: 'provider.invalid-request',
          message: 'Upstream request failed: [validation_error] Validation failed: input/5/output: must be string; input/5/output: must be array; input/5/output: must match a schema in anyOf',
          status: 400,
        },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/free-a (invalid-request)',
      syntheticTextNot: 'error:provider.invalid-request',
    },
  },
};
