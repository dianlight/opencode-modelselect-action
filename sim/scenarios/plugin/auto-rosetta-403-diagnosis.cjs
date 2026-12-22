'use strict';

// A hidden upstream 403 used to appear only as an unnamed synthetic 503
// (`transport`/`unknown`), losing the real status. The proxy now stamps the
// upstream HTTP status and a safe machine code onto the envelope, and the
// session hooks carry that diagnosis into the exclusion log — without ever
// copying provider prose or credentials.
const now = Date.now();

const syntheticBody = JSON.stringify({
  error: {
    message: 'modelselect proxy: upstream error 403 on opencode/free-b; failing over inside proxy (not forwarding provider error)',
    type: 'modelselect_upstream_retry',
    code: 'modelselect_upstream_retry',
    modelselect_kind: 'unknown',
    modelselect_ttl_ms: null,
    modelselect_per_model: null,
    modelselect_upstream_status: 403,
    modelselect_upstream_code: 'free_model_restricted',
  },
});

module.exports = {
  id: 'plugin/auto-rosetta-403-diagnosis',
  component: 'plugin',
  title: 'upstream 403 status and machine code survive the synthetic 503 into the exclusion log',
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
        response: JSON.stringify({
          error: {
            code: 'free_model_restricted',
            message: 'Free models are not available to this account. Bearer supersecret',
          },
        }),
      },
    },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'diag-1',
        model: { providerID: 'opencode', id: 'free-b' },
        response: { status: 503, body: syntheticBody },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'diag-1',
        model: { providerID: 'opencode', id: 'free-b' },
        error: { message: JSON.parse(syntheticBody).error.message, status: 503 },
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyResponseContains: '"modelselect_upstream_status":403',
      exclusionLogContains: ['modelselect_upstream_code', 'upstream HTTP 403 (free_model_restricted)'],
      exclusionLogNotContains: 'paid-limit',
    },
  },
};
