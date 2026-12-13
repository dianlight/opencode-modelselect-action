'use strict';

// The local usage-limits fetch hangs past its abort timeout: the hung
// fetch is cut off by the local timer, the remaining port candidate answers
// fast-fail, and the Zen fallback runs exactly once — no retry beyond the
// fallback, and the fire-and-forget refresh never stalls the turn.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();
const ZEN_URL = 'https://example.test/go/v1/usage';

module.exports = {
  id: 'plugin/usage-fetch-timeout-zen-fallback',
  component: 'plugin',
  title: 'a hung usage-limits fetch is aborted locally and the Zen fallback runs exactly once',
  seed: {
    env: { OPENCODE_PORT: '45999' },
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
      // Stale snapshot (older than the 60s refresh throttle) with a marker
      // percent the Zen payload does not carry.
      '.opencode/.modelselect-cache/usage-limits.json': {
        fetchedAt: now - 3600 * 1000,
        source: 'limits',
        go: {
          rolling: { percent: 11, limited: false, resetsAt: null },
          weekly: { percent: 22, limited: false, resetsAt: null },
          monthly: { percent: 77, limited: false, resetsAt: null },
        },
        budgets: [],
      },
    },
  },
  options: { tier: 'free', taskType: 'review', token: 'test-token', usageUrl: ZEN_URL },
  features: {
    usageFetch: {
      // First limits fetch hangs 5s; the abort timer (2.5s) must cut it off.
      limitsDelayMs: 5000,
      zenUrl: ZEN_URL,
      zenResponse: {
        usage: {
          rolling: { percent: 10, status: 'ok', resetInSec: 3600 },
          weekly: { percent: 20, status: 'ok', resetInSec: 7200 },
          monthly: { percent: 30, status: 'ok', resetInSec: 86400 },
        },
      },
    },
  },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    // Let the fire-and-forget refresh run past the 2.5s abort + fallback.
    { delay: 3500 },
  ],
  expect: {
    plugin: {
      // Env port + default port candidates, then exactly one Zen fallback.
      usageFetchCount: 3,
      usageLimitsContains: '"source":"zen"',
      usageLimitsNotContains: '"percent":77',
    },
  },
};
