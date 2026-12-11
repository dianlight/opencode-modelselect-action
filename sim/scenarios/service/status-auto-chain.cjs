'use strict';

module.exports = {
  id: 'service/status-auto-chain',
  component: 'service',
  title: 'GET /status follows the named session and draws its auto chain in reverse',
  fixture: {
    status: {
      taskType: 'generic',
      tier: 'go',
      model: 'opencode-go/gpt-5.6-luna',
      anchor: 'modelselect/auto-go-first',
      think: 'medium'
    }
  },
  steps: [{ method: 'GET', path: '/status', query: { directory: '{{project}}', sessionId: 'ses_test' } }],
  expect: {
    http: [{
      status: 200,
      jsonContains: {
        rows: [
          { id: 'chain-0', label: 'opencode-go/gpt-5.6-luna', value: 'used', badge: { label: 'auto-go-first' } },
          { id: 'chain-1', label: 'opencode-go/gemini-4-argon', value: 'blocked' }
        ]
      }
    }]
  }
};
