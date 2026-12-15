'use strict';

// A Responses id minted by the first concrete model must not be continued by
// the next one after failover. The plugin drops the stale previous_response_id
// on the next request and re-anchors to full history instead of getting the
// repeated "Responses continuation requires its original connection and model" 400.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };

module.exports = {
  id: 'plugin/auto-rosetta-failover-response-continuation',
  component: 'plugin',
  title: 'concrete failover drops the stale Responses continuation id',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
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
        fetchedAt: Date.now(),
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'paid-a', canonical: 'paid-a', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 'rosetta-1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'http.request',
      with: {
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        requestBody: JSON.stringify({ model: 'auto-rosetta', input: [], previous_response_id: 'resp_from_a' }),
      },
    },
    {
      hook: 'http.response',
      with: {
        kind: 'primary',
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        response: {
          status: 400,
          body: JSON.stringify({
            error: { message: 'Responses continuation requires its original connection and model', type: 'upstream_error' },
          }),
        },
      },
    },
    {
      hook: 'retry',
      with: {
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        error: {
          type: 'invalid_request',
          status: 400,
          message: 'Responses continuation requires its original connection and model',
        },
        attempt: 2,
        decision: { retry: false },
      },
    },
    {
      hook: 'http.request',
      with: {
        sessionID: 'rosetta-1',
        model: VIRTUAL,
        requestBody: JSON.stringify({ model: 'auto-rosetta', input: [], previous_response_id: 'resp_from_a' }),
      },
    },
  ],
  expect: {
    plugin: {
      decisionRetry: true,
      switchedCount: 0,
      requestBodyPreviousResponseId: null,
    },
  },
};
