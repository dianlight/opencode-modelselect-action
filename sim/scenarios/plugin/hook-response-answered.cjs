'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/hook-response-answered',
  component: 'plugin',
  title: 'a hook-provided response answers the request without routing or transport',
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
        response: { status: 200, body: '{"ok":true}', headers: { 'content-type': 'application/json' } },
      },
    },
  ],
  expect: {
    plugin: {
      httpStepCount: 1,
      httpStepNoRoutingHeaders: true,
      httpStepFetchCount: 0,
      responseStatus: 200,
      responseBody: '{"ok":true}',
      requestBodyModel: 'auto-free-first',
      statusSourceContains: '+intercept',
      noSwitch: true,
    },
  },
};
