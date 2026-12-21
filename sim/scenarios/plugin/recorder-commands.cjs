'use strict';

module.exports = {
  id: 'plugin/recorder-commands',
  component: 'plugin',
  title: 'recorder command smoke (no-op routing)',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: { providerID: 'modelselect', id: 'auto-free-first' }, messages: [] } },
  ],
  expect: { plugin: { noSwitch: true } },
};
