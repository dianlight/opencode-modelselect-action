'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const CONCRETE = { providerID: 'opencode', id: 'claude-haiku-5-5' };
const NEXT = { providerID: 'opencode-go', id: 'claude-haiku-5-5' };
const now = Date.now();

module.exports = {
  id: 'plugin/model-unavailable-after-protocol-failsoft',
  component: 'plugin',
  title: 'model unavailable after protocol fail-soft skips tried refs and retries next chain candidate',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: 'opencode/claude-haiku-5-5',
              free: 'opencode/free-model',
              go_ranked: [
                { model: 'opencode/claude-haiku-5-5', score: 90 },
                { model: 'opencode-go/claude-haiku-5-5', score: 89 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'claude-haiku-5-5', canonical: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
            { provider: 'opencode', id: 'free-model', canonical: 'free-model', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'claude-haiku-5-5', canonical: 'claude-haiku-5-5', blended_cost: 0.2, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'go', taskType: 'code', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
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
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: CONCRETE,
        error: new Error('Model unavailable: opencode/claude-haiku-5-5'),
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      catalogMissRef: 'opencode/claude-haiku-5-5',
      switchTarget: VIRTUAL,
      syntheticContains: `using ${NEXT.providerID}/${NEXT.id}`,
    },
  },
};
