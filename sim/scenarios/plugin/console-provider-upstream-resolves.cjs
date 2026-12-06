'use strict';

/**
 * Regression: `modelselect proxy: no upstream for provider 'openrouter'`.
 *
 * The registry/chain rows carry the catalog slug (`openrouter`) while the
 * provider registry registers the console-connected runtime id
 * (`console-openrouter`). captureUpstream must enumerate the registry (not
 * just the HTTP inventory, which cannot authenticate on password-protected
 * dynamic-port hosts) and upstreamFor must alias the two forms, so a stamped
 * session request forwards instead of dying with a hard 502.
 */

module.exports = {
  id: 'plugin/console-provider-upstream-resolves',
  component: 'plugin',
  title: 'a stamped openrouter pick forwards to the console-openrouter upstream',
  seed: {
    files: {},
  },
  features: {
    providers: {
      'console-openrouter': {
        baseURL: 'https://example.test/console-openrouter/v1',
        headers: { 'x-org-id': 'org-1' },
        models: ['nvidia/nemotron-3.5-lightning:free'],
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
          'x-modelselect-provider': 'openrouter',
          'x-modelselect-model': 'nvidia/nemotron-3.5-lightning:free',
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
      // The forward went to the console-connected runtime id's base.
      proxyFetchContains: 'console-openrouter',
      proxyWireModel: 'nvidia/nemotron-3.5-lightning:free',
      proxyResponseContains: 'chatcmpl-1',
    },
  },
};
