'use strict';

// Regression for claim-1 hardening: auto-rosetta is always virtual. A
// classified upstream failure on a `modelselect/auto-rosetta` session arms
// failover and re-resolves the pinned upstream THROUGH THE PROXY, but
// `ctx.session.switchModel` is NEVER called to move the session to a concrete
// model (no `isVirtual=false` explicit-model branch for rosetta; `api.id` is
// not rewritten to the pick; `auto-origin` provenance is not cleared).
const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-failover-stays-virtual',
  component: 'plugin',
  title: 'auto-rosetta failover never calls switchModel to a concrete model',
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
                { model: 'opencode/free-b-free', score: 85 },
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
            { provider: 'opencode', id: 'free-b-free', canonical: 'free-b', blended_cost: 0, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', verbose: true },
  steps: [
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-1',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        response: { status: 429 },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-1',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: { decisionRetry: true, switchedCount: 0 },
  },
};
