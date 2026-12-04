'use strict';

/**
 * Budget rows used to build their id from `idOf(budget.id) + '-' +
 * idOf(model)`: up to 84 chars (the host caps row ids at 40) and duplicated
 * whenever an empty budget id or a truncated name repeated. One oversized or
 * duplicated id makes `guestStatusViewSchema` reject the whole answer, so the
 * section blanked. Ids are index-based now; the names stay in label/tooltip.
 */

const LONG = 'z'.repeat(200);

module.exports = {
  id: 'service/status-budget-row-ids',
  component: 'service',
  title: 'budget rows keep schema-valid unique ids for long or colliding names',
  fixture: {
    usage: {
      fetchedAt: 1,
      source: 'limits',
      go: { monthly: { percent: 42, limited: false, resetsAt: null } },
      budgets: [
        {
          id: '',
          models: [
            { name: 'gpt-5', spent: 1.5, limit: 10, percent: 15, resetsAt: null },
            { name: 'gpt-5', spent: 2.5, limit: 10, percent: 25, resetsAt: null },
          ],
        },
        {
          id: LONG,
          models: [{ name: LONG, spent: 3.5, limit: 10, percent: 35, resetsAt: null }],
        },
        {
          id: LONG,
          models: [{ name: LONG, spent: 4.5, limit: 10, percent: 45, resetsAt: null }],
        },
      ],
    },
  },
  steps: [{ method: 'GET', path: '/status', query: { directory: '{{project}}' } }],
  expect: {
    http: [
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'budget-0', label: 'gpt-5', value: '$1.50 / $10.00' },
            { id: 'budget-1', label: 'gpt-5' },
            { id: 'budget-2' },
            { id: 'budget-3' },
          ],
        },
      },
    ],
  },
};
