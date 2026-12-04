'use strict';

/**
 * The Small Model must succeed whenever ANY model in its chain can answer.
 * `data/model-config-v2.json::small-model.models` carries 15 ids, so a fixed
 * attempt bound below that (the old hard-coded 8) silently dropped candidates
 * that could have replied. This walks a 12-candidate chain whose ninth entry
 * is the only one that answers; a bounded walk leaves the caller with the
 * eighth failure instead.
 */

const now = Date.now();
const chain = Array.from({ length: 12 }, (_, i) => ({
  model: `opencode/small-${i + 1}`,
  score: 99 - i,
  blended_cost: 0,
}));
const catalogModels = chain.map((row) => ({
  provider: 'opencode',
  id: row.model.split('/')[1],
  canonical: row.model.split('/')[1],
  blended_cost: 0,
  context: 200000,
}));
const unavailable = JSON.stringify({ error: { message: 'Service Unavailable' } });

module.exports = {
  id: 'plugin/auto-small-walks-full-chain',
  component: 'plugin',
  title: 'the Small Model walks past the 8th candidate to the model that can answer',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/small-1',
              free_ranked: chain,
              go_ranked: [{ model: 'opencode-go/small-go', score: 80, blended_cost: 0.1 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: { providers: { opencode: {}, 'opencode-go': {} }, models: catalogModels },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'name this session' },
        // Reply 0 feeds the startup inventory probe. Replies 1..8 are the
        // first eight proxy forwards — bare 5xx, so they latch nothing and
        // insert no availability refresh between forwards. Reply 9 is the
        // ninth forward, the candidate that answers. (A rate-limit body would
        // latch and interleave a probe per attempt, shifting this queue.)
        responses: [
          { status: 200, response: '{}' },
          ...Array.from({ length: 8 }, () => ({ status: 503, response: unavailable })),
          { status: 200, response: JSON.stringify({ ok: true }) },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 9,
      proxyWireModels: [
        'small-1',
        'small-2',
        'small-3',
        'small-4',
        'small-5',
        'small-6',
        'small-7',
        'small-8',
        'small-9',
      ],
      proxyResponseContains: '"ok":true',
      noSwitch: true,
    },
  },
};
