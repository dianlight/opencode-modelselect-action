'use strict';

// auto-rosetta on a stamped/session request: an upstream 401 whose body is a
// wallet condition ("Insufficient balance", as Zen/Go answer when the account
// cannot pay) is a spend limit, not a rejected key. It must latch the concrete
// model as a quota kind (free-exhausted / paid-limit), never as `auth`.
const now = Date.now();
module.exports = {
  id: 'plugin/auto-rosetta-upstream-401-balance-limit',
  component: 'plugin',
  title: 'auto-rosetta latches a 401 empty wallet as a limit, not auth',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/paid-a', free: 'opencode/free-a' } } },
      },
    },
  },
  options: { tier: 'auto', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1/chat/completions',
        headers: {
          'content-type': 'application/json',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'free-a',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false },
        status: 401,
        response: JSON.stringify({ error: 'Insufficient balance' }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyResponseContains: 'modelselect_upstream_retry',
      freeQuotaContains: '"kind":"exhaustion"',
      freeQuotaNotContains: '"kind":"auth"',
    },
  },
};
