'use strict';

const now = Date.now();
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

// The canary-session shape: every chain candidate is excluded, and the
// configured fallback is itself one of the excluded refs. The terminal
// report lists why it was rejected, so it must not also claim
// "; using <that same ref>".
module.exports = {
  id: 'plugin/fallback-summary-omits-excluded-model',
  component: 'plugin',
  title: 'a fallback report never claims to use a model it just listed as excluded',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            code: {
              go: 'opencode-go/paid-a',
              free: 'opencode/free-b',
              ranked: [
                { model: 'opencode/free-a', score: 95, blended_cost: 1 },
                { model: 'opencode/free-b', score: 90, blended_cost: 1 },
              ],
              free_ranked: [
                { model: 'opencode/free-a', score: 95, blended_cost: 1 },
                { model: 'opencode/free-b', score: 90, blended_cost: 1 },
              ],
              go_ranked: [
                { model: 'opencode-go/paid-a', score: 80, blended_cost: 1 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 1, context: 200000 },
            { provider: 'opencode', id: 'free-b', canonical: 'free-b', context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'code', announce: 'off', maxCost: 0.2, fallbackModel: 'opencode/free-a' },
  steps: [
    { hook: 'context', with: { sessionID: 's3', agent: 'code', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's3', prompt: 'fix this bug' } },
  ],
  expect: {
    plugin: {
      syntheticContains: 'no usable model — checked 1: opencode/free-a (over maxCost $0.2)',
      syntheticTextNot: '; using opencode/free-a',
      promptTextNot: '[modelselect',
    },
  },
};
