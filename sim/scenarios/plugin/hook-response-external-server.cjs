'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/hook-response-external-server',
  component: 'plugin',
  title: 'an external OpenCode server at the floor also answers from the hook response',
  seed: {
    env: { MODELSELECT_OPENCHAMBER: 'off' },
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  appVersion: '2.4.4',
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
    {
      hook: 'http.request',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        requestBody: JSON.stringify({ model: VIRTUAL.id, messages: [] }),
        response: { status: 200, body: '{"external":true}' },
      },
    },
  ],
  expect: {
    plugin: {
      httpStepCount: 1,
      httpStepNoRoutingHeaders: true,
      httpStepFetchCount: 0,
      responseStatus: 200,
      responseBody: '{"external":true}',
      statusSourceContains: '+intercept',
      noSwitch: true,
    },
  },
};
