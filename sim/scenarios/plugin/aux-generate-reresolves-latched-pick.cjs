'use strict';

// An aux (generate/warm) request reuses the session's last pick. When that pick
// is latched (here: a 401 classified as `auth`), reusing it dispatches a known
// dead model forever: aux requests have no retry hook to move off it. The aux
// hook and the http.request reuse guard must re-resolve under the fresh latch.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/aux-generate-reresolves-latched-pick',
  component: 'plugin',
  title: 'an aux request re-resolves a latched pick instead of dispatching it again',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: 'opencode-go/paid-a',
              free: 'opencode/free-a',
              ranked: [
                { model: 'opencode-go/paid-a', score: 95 },
                { model: 'opencode/free-a', score: 85 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/model-config-v2-cache.json': {
        fetchedAt: now,
        config: { schema_version: 2, 'task-types-v2': {} },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode-go', id: 'paid-a', blended_cost: 0.1, context: 200000 },
            { provider: 'opencode', id: 'free-a', blended_cost: 0, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'go', taskType: 'code', announce: 'off' },
  steps: [
    // Primary turn resolves the top candidate.
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    // A 401 on it latches `opencode-go/paid-a` as auth (1h) and arms a retry.
    {
      hook: 'http.response',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        response: { status: 401, body: '{"error":{"message":"unauthorized"}}' },
      },
    },
    // The aux request runs no retry hook: only the latch check can save it.
    { hook: 'generate', with: { sessionID: 's1', model: VIRTUAL } },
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
      headers: { 'x-modelselect-model': 'free-a' },
      noSwitch: true,
    },
  },
};
