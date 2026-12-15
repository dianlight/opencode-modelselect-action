'use strict';

// The proxy hides a real upstream 403 body behind a synthetic 503
// ("upstream error 403; failing over inside proxy") and stamps its verdict
// kind onto the envelope. The http.response hook must trust the stamp:
// before the stamp existed it re-classified the synthetic wording
// (503 + "upstream error" matches EXHAUST_BODY_RE) and latched the model
// as 12h paid-limit, overwriting the proxy's correct auth latch. A
// stamped refusal likewise stays a refusal, never quota.
const now = Date.now();

const syntheticBody = JSON.stringify({
  error: {
    message: 'modelselect proxy: upstream error 403 on opencode/free-b; failing over inside proxy (not forwarding provider error)',
    type: 'modelselect_upstream_retry',
    code: 'modelselect_upstream_retry',
    modelselect_kind: 'auth',
    modelselect_ttl_ms: 3600000,
    modelselect_per_model: true,
  },
});

module.exports = {
  id: 'plugin/auto-rosetta-synthetic-verdict-stamp',
  component: 'plugin',
  title: 'synthetic proxy 503 carries the verdict kind; http.response trusts the stamp, no paid-limit relabel',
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
            { provider: 'opencode', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', canonical: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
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
        status: 403,
        response: JSON.stringify({ error: { message: 'Unauthorized: invalid API key', type: 'authentication' } }),
      },
    },
    {
      // The synthetic body as the host delivers it to http.response. The
      // stamp names auth (1h, already latched by the proxy in the real
      // flow); this hook must record/arm under that name and write no
      // second latch — in particular no paid-limit latch for free-b.
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'stamp-1',
        model: { providerID: 'opencode', id: 'free-b' },
        response: { status: 503, body: syntheticBody },
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyResponseContains: '"modelselect_kind":"auth"',
      freeQuotaContains: 'opencode/free-a',
      freeQuotaNotContains: 'opencode/free-b',
      exclusionLogContains: ['"kind":"auth"', 'opencode/free-b'],
      exclusionLogNotContains: 'paid-limit',
    },
  },
};
