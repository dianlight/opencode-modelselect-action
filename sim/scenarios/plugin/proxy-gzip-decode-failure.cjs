'use strict';

// A request that claims Content-Encoding: gzip but carries bytes that are not
// gzip must end explicitly: the proxy never forwards a body it could not
// decode (and therefore never forwarded a corrupt one upstream).
module.exports = {
  id: 'plugin/proxy-gzip-decode-failure',
  component: 'plugin',
  title: 'an undecodable gzip request body ends explicitly and reaches no upstream',
  seed: { files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          'x-modelselect-provider': 'opencode',
          'x-modelselect-model': 'free-a',
          'x-modelselect-endpoint': 'chat',
          'x-modelselect-virtual': 'auto-free-first',
        },
        body: { model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }] },
        // Any inventory probe at startup still gets a valid empty reply.
        responses: [{ status: 200, response: '{}' }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 400,
      proxyFetchCount: 0,
      proxyResponseContains: 'cannot decode gzip request body',
    },
  },
};
