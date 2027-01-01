'use strict';

const now = Date.now();

// /modelselect off must cancel an armed wait and prevent later wake/retry
// side effects from overriding the manual disable.
module.exports = {
  id: 'plugin/modelselect-off-clears-wait',
  component: 'plugin',
  title: '/modelselect off cancels armed wait and keeps session disabled',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: {
              go: 'opencode-go/free-b',
              free: 'opencode/free-a',
              ranked: [
                { model: 'opencode/free-a', score: 99, blended_cost: 0 },
                { model: 'opencode-go/free-b', score: 98, blended_cost: 0 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          providers: { opencode: {}, 'opencode-go': {} },
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
          ],
        },
      },
      '.opencode/.modelselect-cache/status-s1.json': {
        sessionID: 's1',
        taskType: 'review',
        tier: 'free',
        model: 'opencode/free-a',
        media: [],
      },
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          '*': {
            at: now,
            until: now + 3600000,
            kind: 'rate-limit',
            detail: 'http 429 (opencode/free-a)',
            updatedAt: now,
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    { command: 'modelselect wait', with: { sessionID: 's1' } },
    { command: 'modelselect off', with: { sessionID: 's1' } },
    // Past the wake floor: a cancelled wait must not emit availability/restart.
    { delay: 6000 },
  ],
  expect: {
    plugin: {
      syntheticAllContains: ['waiting for any model in this session chain', 'off for this session'],
      syntheticTextNot: 'model available',
    },
  },
};
