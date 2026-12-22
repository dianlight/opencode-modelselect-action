'use strict';

// A rosetta-anchored session whose host model was moved to a concrete ref by
// something outside modelselect (e.g. OpenChamber's fallbackModel) must be
// reconciled before the retry: restore `modelselect/auto-rosetta` so the next
// attempt dispatches through the proxy, instead of looping on the concrete ref
// while the report claims a virtual next pick.
const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-external-switch-restore',
  component: 'plugin',
  title: 'auto-rosetta failover restores the anchor after a host-side switch',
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
      hook: 'context',
      with: {
        sessionID: 'rosetta-ext',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        messages: [],
        agent: 'review',
      },
    },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-ext',
        model: { providerID: 'opencode', id: 'free-a' },
        response: { status: 429 },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-ext',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      },
    },
    {
      hook: 'http.request',
      with: {
        sessionID: 'rosetta-ext',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        kind: 'primary',
        request: {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto-rosetta', messages: [] }),
        },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 1,
      switchTarget: { providerID: 'modelselect', id: 'auto-rosetta' },
      headers: { 'x-modelselect-provider': 'opencode-go', 'x-modelselect-model': 'paid-a' },
    },
  },
};
