'use strict';

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

// A rejected key (auth, 1h) followed by a real quota exhaustion for the SAME
// model must escalate the latch to the 12h exhaustion window instead of
// keeping the weaker auth kind (markFreeQuota normalizes + escalates).
module.exports = {
  id: 'plugin/quota-latch-escalates-on-stronger-failure',
  component: 'plugin',
  title: 'a later exhaustion escalates a fresh auth latch instead of being ignored',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: {
              go: 'opencode-go/paid-a',
              free: 'opencode/free-a',
              ranked: [
                { model: 'opencode/free-a', score: 95, blended_cost: 0 },
                { model: 'opencode-go/paid-a', score: 85, blended_cost: 0.1 },
              ],
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'auto', taskType: 'review', autoPreference: 'free-first', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'auth', message: '401 unauthorized', status: 401 },
        attempt: 1,
        decision: { retry: false },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'free-a' },
        error: { type: 'quota', message: '402 quota exhausted', status: 402 },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      freeQuotaContains: '"kind":"exhaustion"',
      freeQuotaNotContains: '"kind":"auth"',
    },
  },
};
