'use strict';

const now = Date.now();

// `/modelselect wait` with every target latched: the wait arms, stays armed
// past its minimum wake floor (5s) without claiming availability, and only
// `/modelselect wait stop` ends it. The cap is the give-up deadline, never
// the sleep — here the latch would outlive any short sleep.
module.exports = {
  id: 'plugin/wait-command-armed',
  component: 'plugin',
  title: '/modelselect wait stays armed while the latch is fresh and stops on demand',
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
          // A global latch blocks every chain target, whatever the resolved
          // chain turns out to be.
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
    // Past the 5s wake floor: a fresh latch must keep the wait asleep.
    { delay: 6000 },
    { command: 'modelselect wait stop', with: { sessionID: 's1' } },
  ],
  expect: {
    plugin: {
      syntheticAllContains: ['waiting for any model in this session chain', 'wait stopped'],
      syntheticTextNot: 'model available',
    },
  },
};
