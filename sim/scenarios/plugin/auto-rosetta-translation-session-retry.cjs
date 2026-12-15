'use strict';

const now = Date.now();
const ROSETTA = { providerID: 'modelselect', id: 'auto-rosetta' };

// A target protocol that cannot represent the request is a per-candidate
// failure, not a dead model. On a stamped/session request the proxy answers
// the stamped retryable envelope (503 modelselect_translation_retry, kind
// invalid-request, no latch) and the session retry hook must walk to the next
// chain candidate while keeping the rosetta anchor. Before the fix the 502
// surfaced as a terminal provider error and the session stopped.
module.exports = {
  id: 'plugin/auto-rosetta-translation-session-retry',
  component: 'plugin',
  title: 'a session translation failure retries the next chain candidate',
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
                { model: 'opencode/free-a', score: 95 },
                { model: 'opencode-go/paid-a', score: 90 },
              ],
            },
          },
        },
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
    },
  },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    { hook: 'context', with: { sessionID: 'rosetta-translation-1', agent: 'review', model: ROSETTA, messages: [] } },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-translation-1',
        model: ROSETTA,
        response: {
          status: 503,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            error: {
              message: "modelselect proxy: translation failed (ROSETTA_UNSUPPORTED_FEATURE: rosetta: cannot represent input item(s) [reasoning:reasoning_content] for target 'messages'); failing over inside proxy",
              type: 'modelselect_translation_retry',
              code: 'modelselect_translation_retry',
              modelselect_kind: 'invalid-request',
            },
          }),
        },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-translation-1',
        model: ROSETTA,
        error: {
          type: 'ProviderInternal',
          message: "modelselect proxy: translation failed (ROSETTA_UNSUPPORTED_FEATURE: rosetta: cannot represent input item(s) [reasoning:reasoning_content] for target 'messages')",
          error: { code: 'modelselect_translation_retry', modelselect_kind: 'invalid-request' },
        },
        attempt: 2,
        decision: { retry: false },
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 0,
      syntheticContains: '(invalid-request)',
      syntheticNotContains: 'no usable candidate left',
    },
  },
};
