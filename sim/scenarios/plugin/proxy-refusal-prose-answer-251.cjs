'use strict';

const now = Date.now();

// On a 2.5.1+ server a normal 200 answer that merely discusses refusals —
// including the exact "Additional refusal evidence may be unavailable or
// omitted" note — is a success: relayed as-is, no second candidate tried.
module.exports = {
  id: 'plugin/proxy-refusal-prose-answer-251',
  component: 'plugin',
  title: 'a 2.5.1 normal answer discussing refusal evidence is relayed, never retried as refusal',
  appVersion: '2.5.1',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            'small-model': {
              go: 'opencode-go/small-go',
              free: 'opencode/free-a',
              free_ranked: [{ model: 'opencode/free-a', score: 99, blended_cost: 0 }],
              go_ranked: [{ model: 'opencode-go/small-go', score: 97, blended_cost: 0 }],
              think: 'minimal',
            },
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
            { provider: 'opencode-go', id: 'small-go', canonical: 'small-go', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        body: { model: 'auto-small', prompt: 'explain refusals' },
        // Reply 0 feeds the startup live-inventory probe; reply 1 is the
        // forward: a normal stop answer whose prose quotes the omitted-
        // evidence note and a content_filter finish reason.
        responses: [
          { status: 200, response: '{}' },
          {
            status: 200,
            response: JSON.stringify({
              choices: [{
                finish_reason: 'stop',
                message: {
                  content: 'A content_filter finish means the provider blocked it. Additional refusal evidence may be unavailable or omitted.',
                },
              }],
            }),
          },
        ],
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      proxyFetchCount: 1,
      proxyResponseContains: 'Additional refusal evidence may be unavailable or omitted',
      freeQuotaNotContains: 'opencode/free-a',
      noSwitch: true,
    },
  },
};
