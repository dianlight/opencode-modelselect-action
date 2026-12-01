'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/catalog-miss-inline-reresolve',
  component: 'plugin',
  title: 'http.request catalog-miss guard re-resolves without quota latch and reports',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/b', free: 'opencode/a' } } },
      },
      // Inventory excludes the legacy pick so http.request guard fires.
      '.opencode/.modelselect-cache/runtime-inventory.json': {
        fetchedAt: now,
        models: [{ providerID: 'opencode-go', id: 'b', enabled: true }],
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
