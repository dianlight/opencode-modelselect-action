'use strict';

// A rosetta pick landed by failover must keep its `+failover` provenance.
// The next sticky-reuse turn must never append `+rosetta-sticky` to it,
// while ordinary reuses of an initial rosetta resolve still do.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };

module.exports = {
  id: 'plugin/auto-rosetta-failover-no-sticky-suffix',
  component: 'plugin',
  title: 'auto-rosetta failover pick never gains the rosetta-sticky source suffix',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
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
        fetchedAt: Date.now(),
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', canonical: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 'rosetta-1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'http.request',
      with: { sessionID: 'rosetta-1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        response: { status: 429 },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      },
    },
    { hook: 'context', with: { sessionID: 'rosetta-1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'http.request',
      with: { sessionID: 'rosetta-1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 0,
      statusSourceContains: '+failover',
      statusSourceNotContains: 'rosetta-sticky',
    },
  },
};
