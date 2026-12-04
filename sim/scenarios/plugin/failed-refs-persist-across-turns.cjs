'use strict';

const now = Date.now();
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/failed-refs-persist-across-turns',
  component: 'plugin',
  title: 'fresh failed refs from a prior turn steer the next prompt to the next chain candidate',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: 'opencode-go/paid',
              free: 'opencode/b',
              ranked: [{ model: 'opencode/a', score: 99 }, { model: 'opencode/b', score: 90 }],
              free_ranked: [{ model: 'opencode/a', score: 99 }, { model: 'opencode/b', score: 90 }],
              go_ranked: [{ model: 'opencode-go/paid', score: 80 }],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'a', canonical: 'a', blended_cost: 0, context: 200000 },
            { provider: 'opencode', id: 'b', canonical: 'b', blended_cost: 0, context: 200000 },
          ],
        },
      },
      '.opencode/.modelselect-cache/failed-refs.json': {
        version: 1,
        sessions: {
          s1: [{ ref: 'opencode/a', reason: 'rate-limited', at: now, until: now + 12 * 60 * 1000 }],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'code' },
  steps: [
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'new prompt after a failure' } },
    { hook: 'context', with: { sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'http.request', with: { sessionID: 's1', model: VIRTUAL, requestBody: '' } },
  ],
  expect: {
    plugin: {
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'opencode' },
      noSwitch: true,
    },
  },
};
