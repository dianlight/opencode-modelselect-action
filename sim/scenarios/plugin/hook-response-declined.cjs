'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/hook-response-declined',
  component: 'plugin',
  title: 'no hook response leaves normal virtual routing in charge',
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
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        requestBody: JSON.stringify({ model: VIRTUAL.id, messages: [] }),
      },
    },
  ],
  expect: {
    plugin: {
      httpStepCount: 1,
      httpStepHasRoutingHeaders: true,
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'f' },
      requestBodyModel: 'b',
      statusSourceNotContains: '+intercept',
      noSwitch: true,
    },
  },
};
