'use strict';

// On an auto-rosetta session the host must be on the Responses wire. Its own
// "OpenAI Chat stream ended without finish_reason" means it decoded the
// proxy's Responses stream with a Chat decoder: a wire mismatch, not a
// truncated upstream. The retry hook must re-sync the virtual api (one shot)
// instead of treating it as invalid-output and cascading through the chain on
// the same wrong wire.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };
const now = Date.now();

module.exports = {
  id: 'plugin/rosetta-host-chat-error-resyncs',
  component: 'plugin',
  title: 'a chat-shaped truncation on an auto-rosetta session is treated as a wire mismatch',
  appVersion: '2.5.1',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: 'opencode-go/a',
              free: 'opencode/b',
              ranked: [
                { model: 'opencode-go/a', score: 95 },
                { model: 'opencode/b', score: 85 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': {} },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode-go', id: 'a', blended_cost: 0.1, context: 200000 },
            { provider: 'opencode', id: 'b', blended_cost: 0, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'go', taskType: 'code', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        error: { type: 'error', message: 'OpenAI Chat stream ended without finish_reason' },
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      noSwitch: true,
      statusSourceContains: 'protocol-rosetta-resync',
    },
  },
};
