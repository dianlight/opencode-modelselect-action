'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/variant-rerank-on-refresh',
  component: 'plugin',
  title: 'same-model provider variants re-rank freely after quota/availability refresh',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: {
              go: 'opencode-go/beam-free',
              free: 'opencode/beam-free',
              ranked: [
                { model: 'opencode/beam-free', score: 90 },
                { model: 'opencode-go/beam-free', score: 90 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode-go', id: 'beam-free', canonical: 'beam-free', blended_cost: 0, context: 200000 },
            { provider: 'opencode', id: 'beam-free', canonical: 'beam-free', blended_cost: 0, context: 200000 },
          ],
        },
      },
      // Latch opencode/beam-free so resolver must pick the other variant.
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          'opencode/beam-free': { at: now, until: now + 12 * 60 * 60 * 1000, kind: 'rate-limit' },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', verbose: true },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'http.request', with: { sessionID: 's1', model: VIRTUAL, requestBody: '' } },
  ],
  expect: {
    plugin: {
      headers: { 'x-modelselect-provider': 'opencode-go', 'x-modelselect-model': 'beam-free' },
    },
  },
};
