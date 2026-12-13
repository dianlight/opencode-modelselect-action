'use strict';

const now = Date.now();
const chain = [
  { model: 'opencode/dead-free', score: 99, blended_cost: 0 },
  { model: 'opencode/live-free', score: 98, blended_cost: 0 },
];
const catalogModels = chain.map((row, i) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
  score: row.score - i,
}));

// Host 2.4.4 (>=2.3.2 floor): the leading developer item is the cacheable
// prefix. Failing over from the dead candidate to the live one must forward
// that prefix byte-identical on both attempts.
module.exports = {
  id: 'plugin/proxy-cache-prefix-failover',
  component: 'plugin',
  title: 'stateless failover keeps the leading developer prefix identical on every attempt',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          endpoints: { 'dead-free': 'responses', 'live-free': 'responses' },
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/dead-free',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode-go/small-go', score: 97, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { opencode: {} }, models: catalogModels },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/responses',
        body: {
          model: 'auto-small',
          input: [
            { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'SYS-PREFIX-CACHEABLE' }] },
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
          ],
          stream: false,
        },
        // Reply 0 feeds the startup inventory probe. Reply 1 is the first
        // proxy forward (429). Reply 2 is the failover forward.
        responses: [
          { status: 200, response: '{}' },
          { status: 429, response: JSON.stringify({ error: { message: 'rate limit', type: 'rate_limit' } }) },
          { status: 200, response: JSON.stringify({ ok: true }) },
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 2,
      proxyWireModels: ['dead-free', 'live-free'],
      proxyWirePrefixTexts: ['SYS-PREFIX-CACHEABLE', 'SYS-PREFIX-CACHEABLE'],
      proxyResponseContains: '"ok":true',
    },
  },
};
