'use strict';

// Gap A: a rosetta-origin session can be left on a concrete host model
// (e.g. OpenChamber switched it, or a failed fail-soft turn) with no
// pendingReturn. The prompt hook must restore the rosetta anchor so the
// next turn is routed/managed by Rosetta instead of dispatching direct.
const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-prompt-restores-external-concrete',
  component: 'plugin',
  title: 'prompt hook restores rosetta anchor when host moved session to a concrete model',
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
        sessionID: 'rosetta-ext-prompt',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        messages: [],
        agent: 'review',
      },
    },
    // Host/OpenChamber moved the session to a concrete model outside
    // modelselect; next prompt arrives on that concrete model.
    {
      hook: 'context',
      with: {
        sessionID: 'rosetta-ext-prompt',
        model: { providerID: 'google', id: 'gemma-4-31b-it' },
        messages: [],
        agent: 'review',
      },
    },
    // A later request must be routed through rosetta (virtual anchor), not
    // dispatched as the concrete host model.
    {
      hook: 'http.request',
      with: {
        sessionID: 'rosetta-ext-prompt',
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
      switchedCount: 1,
      switchTarget: { providerID: 'modelselect', id: 'auto-rosetta' },
      httpStepHasRoutingHeaders: true,
    },
  },
};
