'use strict';

// The used chain row's tooltip names the concrete model, not the virtual
// anchor, and leaves Think/Source out entirely. The poisoned source string
// (repeated +rosetta-sticky) must never leak into the tooltip.
module.exports = {
  id: 'service/status-used-tooltip-model',
  component: 'service',
  title: 'used-row tooltip shows the concrete model and omits Think/Source',
  fixture: {
    catalog: {
      fetchedAt: 0,
      config: {
        'task-types': {
          generic: {
            go: 'p/m',
            free: 'p/m',
            go_ranked: [{ model: 'p/m', score: 1 }],
            free_ranked: [],
          },
        },
      },
    },
    status: {
      taskType: 'generic',
      tier: 'go',
      model: 'p/m',
      anchor: 'modelselect/auto-go-first',
      decision: 'kept:error',
      think: 'minimal',
      variant: 'Default',
      source: 'cache+v2+failover+rosetta-sticky+rosetta-sticky+rosetta-sticky',
    },
  },
  steps: [
    { method: 'GET', path: '/status', query: { directory: '{{project}}', sessionId: 'ses_test' } },
  ],
  expect: {
    http: [
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'chain-0', label: '#1 p/m', value: 'used', tooltip: 'p/m · #1/1 · Decision kept:error' },
          ],
        },
      },
    ],
  },
};
