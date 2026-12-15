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
            { id: 'chain-0', label: '#2 opencode-go/gpt-5.6-luna', icon: 'arrow-down-s-line', value: 'used', badge: { label: 'auto-go-first' }, actions: [{ id: 'models-toggle', label: '▾' }] }
          ]
        }
      },
      { status: 200, jsonContains: { ok: true } },
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'chain-0', label: '#2 opencode-go/gpt-5.6-luna', icon: 'arrow-up-s-line', value: 'used', actions: [{ id: 'models-toggle', label: '▴' }] },
            { id: 'chain-1', label: '#1 opencode-go/gemini-4-argon', value: 'blocked' }
          ]
        }
      }
    ]
  }
};
