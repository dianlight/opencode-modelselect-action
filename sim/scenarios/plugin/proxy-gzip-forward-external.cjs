'use strict';

const zlib = require('node:zlib');

// External-server twin of plugin/proxy-gzip-forward: the plugin runs loaded
// by a standalone OpenCode 2.4.3 server (no OpenChamber host) and the same
// loopback proxy must decode/rewrite/re-encode gzipped bodies identically.
module.exports = {
  id: 'plugin/proxy-gzip-forward-external',
  component: 'plugin',
  title: 'an external OpenCode 2.4.3 server forwards gzipped bodies like the bundled host',
  seed: { env: { MODELSELECT_OPENCHAMBER: 'off' }, files: {} },
  options: { tier: 'free', taskType: 'review', announce: 'off' },
  appVersion: '2.4.3',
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
        rawBody: zlib.gzipSync(JSON.stringify({
          model: 'auto-free-first',
          messages: [{ role: 'user', content: 'hello gzip' }],
        })),
        responses: [{ status: 200, response: JSON.stringify({ ok: true }) }],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 1,
      proxyWireModel: 'free-a',
      proxyResponseContains: '"ok":true',
    },
  },
};
