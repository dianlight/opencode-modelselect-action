'use strict';

/**
 * Console-configured provider: the runtime entry is `console-<slug>` and its
 * credential is the OpenCode API key (auth.json `opencode`), not a key of the
 * provider's own. A catalog-slug entry (`freemodel`, e.g. from models.dev)
 * must never win over the console-connected runtime entry: that direct base
 * rejects the OpenCode key with `401 Unauthorized - Invalid token`.
 */

module.exports = {
  id: 'plugin/console-provider-auth-via-opencode-key',
  component: 'plugin',
  title: 'a console provider forwards to its console upstream with the OpenCode key',
  seed: {
    files: {
      'auth.json': { opencode: { type: 'api', key: 'zen-key' } },
    },
  },
  features: {
    providers: {
      // Catalog-slug entry, as a models.dev-backed registry may expose it.
      freemodel: {
        baseURL: 'https://direct.example.test/freemodel/v1',
        headers: {},
        models: ['gpt-6-luna'],
      },
      // The console-connected runtime provider the user actually configured.
      'console-freemodel': {
        baseURL: 'https://example.test/console-freemodel/v1',
        headers: { 'x-opencode-org-id': 'org-1' },
        models: ['gpt-6-luna'],
      },
    },
  },
  options: { tier: 'free', taskType: 'generic' },
  steps: [
    {
      hook: 'proxy.request',
      with: {
        path: '/v1/chat/completions',
        headers: {
          'x-modelselect-provider': 'freemodel',
          'x-modelselect-model': 'gpt-6-luna',
          'x-modelselect-endpoint': 'chat',
        },
        body: { model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }] },
        response: JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
      },
    },
  ],
  expect: {
    plugin: {
      proxyStatus: 200,
      // The console-connected runtime entry wins over the catalog slug.
      proxyFetchContains: 'console-freemodel',
      // …and the request carries the OpenCode key, not a provider token.
      proxyFetchHeaderContains: { authorization: 'Bearer zen-key' },
      proxyResponseContains: 'chatcmpl-1',
    },
  },
};
