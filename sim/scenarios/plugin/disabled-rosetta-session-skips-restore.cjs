'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };

module.exports = {
  id: 'plugin/disabled-rosetta-session-skips-restore',
  component: 'plugin',
  title: 'disabled session flag prevents auto-rosetta anchor restore/routing',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
      '.opencode/.modelselect-cache/disabled-s1.json': {
        disabled: true,
        updatedAt: Date.now(),
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'always' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
  ],
  expect: { plugin: { noSwitch: true, promptTextEquals: 'review this diff', syntheticCount: 0 } },
};
