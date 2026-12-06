'use strict';

// A generic upstream failure fingerprint in a 4xx body is not spent quota:
// only explicit quota/limit wording may latch a model. A real 429 still does.
const now = Date.now();

module.exports = {
  id: 'plugin/generic-400-no-quota-latch',
  component: 'plugin',
  title: 'generic 4xx upstream error does not latch a model; 429 still does',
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
            { provider: 'opencode', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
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
        sessionID: 'latch-1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: {
          status: 400,
          // Generic upstream failure wording, no quota signal.
          body: JSON.stringify({ error: { message: 'Upstream request failed: upstream provider error' } }),
        },
      },
    },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'latch-1',
        model: { providerID: 'opencode', id: 'free-b' },
        response: {
          status: 429,
          body: JSON.stringify({ error: { message: 'rate limit hit' } }),
        },
      },
    },
  ],
  expect: {
    plugin: {
      freeQuotaNotContains: 'opencode/free-a',
      freeQuotaContains: 'opencode/free-b',
    },
  },
};
