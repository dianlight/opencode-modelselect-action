'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/hook-response-below-floor',
  component: 'plugin',
  title: 'below OpenCode 2.4.4 the response field is ignored and normal routing runs',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  appVersion: '2.4.3',
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
    {
      hook: 'http.request',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        requestBody: JSON.stringify({ model: VIRTUAL.id, messages: [] }),
        response: { status: 200, body: '{"legacy":true}' },
      },
    },
  ],
  expect: {
    plugin: {
      httpStepCount: 1,
      httpStepHasRoutingHeaders: true,
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'f' },
      requestBodyModel: 'b',
      responseStatus: 200,
      responseBody: '{"legacy":true}',
      statusSourceNotContains: '+intercept',
      noSwitch: true,
    },
  },
};
