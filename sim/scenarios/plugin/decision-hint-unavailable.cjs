'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/decision-hint-unavailable',
  component: 'plugin',
  title: 'decision hint unavailable falls back to local routing',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off', decisionHint: true, opencodeVersion: '2.4.5' },
  appVersion: '2.4.5',
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
  ],
  expect: { plugin: { promptTextEquals: 'review this diff', syntheticCount: 0, noSwitch: true } },
};
