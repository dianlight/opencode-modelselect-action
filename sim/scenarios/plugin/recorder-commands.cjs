'use strict';

module.exports = {
  id: 'plugin/recorder-commands',
  component: 'plugin',
  title: 'recorder command exercise',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: 4102444800000,
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    { command: 'modelselect recorder start', with: { sessionID: 's1' } },
    { command: 'modelselect recorder pick free/model-x', with: { sessionID: 's1' } },
    { hook: 'http.response', with: { sessionID: 's1', model: { providerID: 'modelselect', id: 'auto-free-first' }, response: { status: 200, body: '{}' } } },
    { command: 'modelselect recorder done my notes here', with: { sessionID: 's1' } },
  ],
  expect: { plugin: { syntheticContains: 'PROVISIONAL', syntheticCount: 3 } },
};
