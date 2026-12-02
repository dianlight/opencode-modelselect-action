'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };

module.exports = {
  id: 'plugin/auto-rosetta-routes-like-virtual',
  component: 'plugin',
  title: 'auto-rosetta routes through normal selection rules and stamps pick headers',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
  ],
  expect: {
    plugin: {
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'f', 'x-modelselect-virtual': 'auto-rosetta' },
      noSwitch: true,
    },
  },
};
