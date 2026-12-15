'use strict';

// P9: a Responses request carrying a hosted web_search tool cannot be
// represented on the google target (the library would silently degrade it to
// an empty googleSearch), so whole-document validation rejects it with
// ROSETTA_UNSUPPORTED_FEATURE before anything is dispatched: on a stamped
// request the proxy returns the retryable translation envelope (503) and the
// upstream is never called, so the session hooks can fail over to a candidate
// whose protocol represents the request instead of acting on a degraded one.
module.exports = {
  id: 'plugin/auto-rosetta-hosted-tool-google-rejected',
  component: 'plugin',
  title: 'auto-rosetta rejects a hosted web_search tool for google instead of silently degrading it',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        upstreamPath: '/v1beta/models/b:generateContent',
        headers: {
          'content-type': 'application/json',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'google',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: {
          model: 'auto-rosetta',
          input: [{ role: 'user', content: [{ type: 'input_text', text: 'search for this' }] }],
          tools: [{ type: 'web_search_preview' }],
          stream: false,
        },
        response: '{}',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 503,
      proxyFetchCount: 0,
      proxyResponseContains: 'ROSETTA_UNSUPPORTED_FEATURE',
    },
  },
};
