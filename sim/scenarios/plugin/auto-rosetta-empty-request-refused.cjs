'use strict';

// A translation that would dispatch no conversation at all is refused with an
// explicit local error; the upstream's cryptic 400 is never the first signal.
module.exports = {
  id: 'plugin/auto-rosetta-empty-request-refused',
  component: 'plugin',
  title: 'auto-rosetta refuses an empty translated request',
  seed: { files: {} },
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
          'x-modelselect-model': 'b',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-rosetta',
        },
        body: { model: 'auto-rosetta', stream: false },
        response: '{}',
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 502,
      proxyFetchCount: 0,
      proxyResponseContains: 'ROSETTA_EMPTY_REQUEST',
    },
  },
};
