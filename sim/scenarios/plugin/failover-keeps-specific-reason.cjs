'use strict';

const now = Date.now();

// The proxy hides upstream errors on rosetta requests, so a later retry can
// only see the host stream symptom (`error:provider.invalid-output`). That
// generic symptom must not overwrite the `auth` reason already classified
// from the real 401.
module.exports = {
  id: 'plugin/failover-keeps-specific-reason',
  component: 'plugin',
  title: 'a generic stream error does not overwrite the classified auth reason',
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
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'runtime-1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: { status: 401 },
      },
    },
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
    {
      // A bare transport failure: no quota wording, so no latch is written
      // and no new failover is armed.
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'runtime-1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: { status: 503, body: 'upstream connect error' },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'runtime-1',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'provider.invalid-output', message: 'OpenAI Chat stream ended without finish_reason' },
        attempt: 3,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticContains: 'opencode/free-a (auth)',
      syntheticTextNot: 'error:provider.invalid-output',
    },
  },
};
