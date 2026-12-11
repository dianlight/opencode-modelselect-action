'use strict';

module.exports = {
  id: 'service/status-auto-chain',
  component: 'service',
  title: 'GET /status follows the named session and opens its auto chain from the used row',
  fixture: {
    status: {
      taskType: 'generic',
      tier: 'go',
      model: 'opencode-go/gpt-5.6-luna',
      anchor: 'modelselect/auto-go-first',
      think: 'medium'
    }
  },
  steps: [
    { method: 'GET', path: '/status', query: { directory: '{{project}}', sessionId: 'ses_test' } },
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'models-toggle' } },
    { method: 'GET', path: '/status', query: { directory: '{{project}}', sessionId: 'ses_test' } },
  ],
  expect: {
    http: [
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'chain-0', label: 'opencode-go/gpt-5.6-luna', value: 'used', badge: { label: 'auto-go-first' }, actions: [{ id: 'models-toggle' }] }
          ]
        }
      },
      { status: 200, jsonContains: { ok: true } },
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'chain-0', label: 'opencode-go/gpt-5.6-luna', value: 'used', actions: [{ id: 'models-toggle', label: 'Hide list' }] },
            { id: 'chain-1', label: 'opencode-go/gemini-4-argon', value: 'blocked' }
          ]
        }
      }
    ]
  }
};
