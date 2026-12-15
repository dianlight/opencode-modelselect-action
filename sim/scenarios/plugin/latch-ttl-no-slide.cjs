'use strict';

// A stateless verdict supplies an explicit ttlMs on every failure. A repeated
// same-kind failure must keep the first-detection window: only a stronger kind
// or an explicit absolute deadline may move `until`.
const now = Date.now();
const firstAt = now - 60_000;
// A fixed far-future deadline: the runner's clock and the scenario clock are
// not the same instant, so assert on a literal instead of a computed offset.
const firstUntil = 2_000_000_000_000;

module.exports = {
  id: 'plugin/latch-ttl-no-slide',
  component: 'plugin',
  title: 'a repeated auth failure does not slide a fresh latch deadline',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: { 'task-types': { review: { go: 'opencode-go/paid-a', free: 'opencode/free-a' } } },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', canonical: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
      '.opencode/.modelselect-cache/free-quota.json': {
        version: 2,
        models: {
          'opencode/free-a': {
            at: firstAt,
            until: firstUntil,
            kind: 'auth',
            detail: 'http 401',
            updatedAt: firstAt,
          },
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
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
        status: 403,
        response: JSON.stringify({ error: { message: 'Unauthorized: invalid API key', type: 'authentication' } }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyResponseContains: '"modelselect_kind":"auth"',
      freeQuotaContains: String(firstUntil),
    },
  },
};
