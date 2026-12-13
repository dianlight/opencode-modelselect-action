'use strict';

const zlib = require('node:zlib');

// A gzipped request body is decoded before inspection/rewriting and forwarded
// gzipped again with the encoding contract intact: the upstream receives the
// rewritten model and the original payload, never partially decoded bytes.
module.exports = {
  id: 'plugin/proxy-gzip-forward',
  component: 'plugin',
  title: 'a gzipped request body is decoded, rewritten, and forwarded gzipped',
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
