'use strict';

// A request body with a Content-Encoding the proxy cannot decode (br here)
// is rejected terminally: the proxy never forwards opaque bytes it cannot
// inspect or rewrite, and no upstream candidate receives the body.
module.exports = {
  id: 'plugin/proxy-unsupported-encoding',
  component: 'plugin',
  title: 'an unsupported content encoding ends explicitly and reaches no upstream',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'br',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'free-a',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-free-first',
        },
        body: { model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }] },
        responses: [{ status: 200, response: '{}' }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 400,
      proxyFetchCount: 0,
      proxyResponseContains: 'modelselect_request_encoding',
    },
  },
};
