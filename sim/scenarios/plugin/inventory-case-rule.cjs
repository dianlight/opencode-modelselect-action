'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/inventory-case-rule',
  component: 'plugin',
  title: 'inventory gate folds provider case only — a model-id case mismatch is a catalog miss',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/b', free: 'opencode/a' } } },
      },
      // The inventory serves the SAME model under a different model-id case.
      // Provider case folds, model ids stay exact (the core rule), so the
      // pick `opencode/a` is absent and the guard reports a catalog miss —
      // lowercasing the whole ref used to hide this mismatch.
      '.opencode/.modelselect-cache/runtime-inventory.json': {
        fetchedAt: now,
        models: [{ providerID: 'OpenCode', id: 'A', enabled: true }],
      },
    },
  },
  options: { tier: 'free', taskType: 'review', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'http.request', with: { sessionID: 's1', model: VIRTUAL, requestBody: '' } },
  ],
  expect: {
    plugin: {
      catalogMissRef: 'opencode/a',
      syntheticContains: 'chain failover',
    },
  },
};
