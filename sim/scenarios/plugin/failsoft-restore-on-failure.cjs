'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const CONCRETE = { providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' };
const now = Date.now();

module.exports = {
  id: 'plugin/failsoft-restore-on-failure',
  component: 'plugin',
  title: 'failed landed fail-soft turn keeps concrete model for failure-driven restore',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
          },
          endpoints: { 'muse-spark-1.3-contributor-free': 'responses' },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'muse-spark-1.3-contributor-free', canonical: 'muse-spark-1.3-contributor-free', blended_cost: 0, context: 200000 },
            { provider: 'opencode', id: 'gc', canonical: 'gc', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
        attempt: 1,
        decision: { retry: false },
      },
    },
    // Landed concrete turn fails.
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 's1',
        model: CONCRETE,
        response: { status: 429 },
      },
    },
    // Next prompt on concrete model should restore anchor.
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: CONCRETE, messages: [] } },
    // The failed turn must not erase the provenance: that record is what a
    // later turn (or a failover arm) uses to return to the auto anchor.
    { probe: 'afterFailedTurn', probeSession: 's1' },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 1,
      switchTarget: CONCRETE,
      contextModel: CONCRETE,
      virtualApiProbes: {
        afterFailedTurn: {
          provenance: {
            origin: 'auto-free-first',
            concrete: 'opencode/muse-spark-1.3-contributor-free',
            pendingReturn: true,
            failed: true,
          },
        },
      },
    },
  },
};
