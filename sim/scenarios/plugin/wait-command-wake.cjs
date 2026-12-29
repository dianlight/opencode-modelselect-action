'use strict';

const now = Date.now();

// `/modelselect wait` wakes at the earliest latch expiry (floored at 5s),
// not at the cap. With no failed turn to resume (`lastFailoverAt` empty) the
// wake is notify-only: "model available — resend to continue", and the wait
// is gone, so a later `wait stop` reports nothing armed.
module.exports = {
  id: 'plugin/wait-command-wake',
  component: 'plugin',
  title: '/modelselect wait wakes when the latch expires and notifies without a failed turn',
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
          // Expires almost immediately: the wait must wake on the next tick
          // (5s floor), well before the 12h cap.
          '*': {
            at: now,
            until: now + 300,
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
    { delay: 6000 },
    { command: 'modelselect wait stop', with: { sessionID: 's1' } },
  ],
  expect: {
    plugin: {
      syntheticAllContains: [
        'waiting for any model in this session chain',
        'model available — resend to continue',
        'no wait armed',
      ],
      syntheticTextNot: 'wait stopped',
    },
  },
};
