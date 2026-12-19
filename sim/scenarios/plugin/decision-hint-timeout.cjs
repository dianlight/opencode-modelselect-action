'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/decision-hint-timeout',
  component: 'plugin',
  title: 'decision hint timeout falls back',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'auto', announce: 'off', decisionHint: true, decisionHintTimeoutMs: 1, opencodeVersion: '2.4.6', capabilityDecisionClassify: true },
  appVersion: '2.4.6',
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
  ],
  expect: { plugin: { syntheticCount: 0 } },
};
