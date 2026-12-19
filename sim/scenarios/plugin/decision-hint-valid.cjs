'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/decision-hint-valid',
  component: 'plugin',
  title: 'decision hint capable runs without crashing',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' }, code: { go: 'g/c', free: 'f/d' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'auto', announce: 'off', decisionHint: true, opencodeVersion: '2.4.6', capabilityDecisionClassify: true },
  appVersion: '2.4.6',
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'implement a feature' } },
  ],
  expect: { plugin: { syntheticCount: 0 } },
};
