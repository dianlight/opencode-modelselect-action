'use strict';

// Gap B: after an external concrete switch (anchor could not stick, so
// failover landed on a concrete candidate once), a subsequent failure on a
// different concrete model must NOT give up with "no candidate left" while
// untried candidates remain. Rosetta should keep managing errors.
const now = Date.now();

module.exports = {
  id: 'plugin/auto-rosetta-external-switch-continues-after-recon-switch',
  component: 'plugin',
  title: 'external-switch reconciliation keeps walking chain after one concrete switch',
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
                { model: 'opencode/free-c-free', score: 80 },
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
            { provider: 'opencode', id: 'free-c-free', canonical: 'free-c', blended_cost: 0, context: 200000 },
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
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'modelselect', id: 'auto-rosetta' },
        messages: [],
        agent: 'review',
      },
    },
    // First failure on virtual-picked model.
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode', id: 'free-a' },
        response: { status: 429 },
      },
    },
    // Retry while host is on concrete free-a (external). Restore succeeds,
    // virtual failover to paid-a.
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 2,
        decision: { retry: false },
      },
    },
    // paid-a fails too.
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode-go', id: 'paid-a' },
        response: { status: 429 },
      },
    },
    // Host switched to a different concrete model (not the landed one). This
    // forces externalForcedConcrete path and sets recon.switched=true.
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode', id: 'rogue-host-model' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 3,
        decision: { retry: false },
      },
    },
    // The concretely-landed model fails.
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode', id: 'free-b-free' },
        response: { status: 429 },
      },
    },
    // Host is on another concrete model again; recon.switched is already
    // true. Old code gave up ("no candidate left"). Fixed code must keep
    // walking to the next untried candidate.
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-recon-continue',
        model: { providerID: 'opencode', id: 'another-rogue' },
        error: { type: 'rate_limit', message: '429 too many requests', status: 429 },
        attempt: 4,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      syntheticTextNot: 'no candidate left',
      syntheticContains: 'using opencode/free-c-free',
      switchedCount: 3,
      switchTarget: { providerID: 'opencode', id: 'free-c-free' },
    },
  },
};
