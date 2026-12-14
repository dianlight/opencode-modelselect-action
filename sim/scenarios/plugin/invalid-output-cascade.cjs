'use strict';

// A truncated provider stream (host `provider.invalid-output`: "OpenAI Chat
// stream ended without finish_reason", HTTP 200) is a per-candidate stream
// failure, not quota: each failure must arm the cascade, exclude that ref
// with cause `invalid-output`, latch nothing, and advance to the next
// candidate until one completes. Regression for a session that died after
// two attempts with 34 candidates untried.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();
const models = Array.from({ length: 4 }, (_, i) => ({ providerID: 'opencode-go', id: `m${i}` }));
const chain = models.map((m, i) => ({
  model: `${m.providerID}/${m.id}`,
  score: 100 - i,
  blended_cost: 0.5,
}));
const catalogModels = models.map((m) => ({
  provider: m.providerID,
  id: m.id,
  canonical: m.id,
  blended_cost: 0.5,
  context: 200000,
}));
const invalidOutput = {
  type: 'provider.invalid-output',
  message: 'OpenAI Chat stream ended without finish_reason',
  status: 200,
};

module.exports = {
  id: 'plugin/invalid-output-cascade',
  component: 'plugin',
  title: 'successive truncated streams (invalid-output) walk the chain without latching',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: `${models[0].providerID}/${models[0].id}`,
              free: 'opencode/free-a',
              ranked: chain,
              go_ranked: chain,
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { 'opencode-go': {}, opencode: {} }, models: catalogModels },
      },
    },
  },
  options: { tier: 'go', taskType: 'code', announce: 'off', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: { sessionID: 's1', model: models[0], error: invalidOutput, decision: { retry: false } },
    },
    {
      hook: 'retry',
      with: { sessionID: 's1', model: models[1], error: invalidOutput, decision: { retry: false } },
    },
    {
      hook: 'retry',
      with: { sessionID: 's1', model: models[2], error: invalidOutput, decision: { retry: false } },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      noSwitch: true,
      syntheticContains:
        'chain failover — excluded 3: opencode-go/m0 (invalid-output), opencode-go/m1 (invalid-output), opencode-go/m2 (invalid-output); using opencode-go/m3',
    },
  },
};
