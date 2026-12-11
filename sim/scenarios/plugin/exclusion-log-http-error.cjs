'use strict';

// A real upstream failure is persisted with its status and body, redacted,
// so the Models tab can show the full log behind an exclusion instead of the
// bare reason string.
const now = Date.now();

module.exports = {
  id: 'plugin/exclusion-log-http-error',
  component: 'plugin',
  title: 'a classified HTTP failure lands in the bounded exclusion log, redacted',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: { go: 'opencode-go/paid-a', free: 'opencode/free-a' },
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
        sessionID: 'log-1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: {
          status: 429,
          body: JSON.stringify({
            error: {
              message: 'daily quota exhausted',
              authorization: 'Bearer supersecrettoken12345',
            },
          }),
        },
      },
    },
  ],
  expect: {
    plugin: {
      freeQuotaContains: '"*"',
      exclusionLogContains: ['"ref":"opencode/free-a"', 'daily quota exhausted', '"status":429'],
      exclusionLogNotContains: 'supersecrettoken12345',
    },
  },
};
