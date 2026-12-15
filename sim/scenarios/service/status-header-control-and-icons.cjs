'use strict';

module.exports = {
  id: 'service/status-header-control-and-icons',
  component: 'service',
  title: 'status answers carry fixed-row icons, an Exhausted accordion and a header router control',
  steps: [
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'exhausted-toggle' } },
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'status-refresh' } },
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'routing-sync', value: 'off' } },
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
  ],
  expect: {
    http: [
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'task', icon: 'task-line' },
            { id: 'model', icon: 'cpu-line' },
            { id: 'exhausted', icon: 'arrow-down-s-line', actions: [{ id: 'exhausted-toggle', label: '▾' }] },
            { id: 'updated', actions: [{ id: 'status-refresh', label: '⟳' }] },
          ],
          controls: [{ kind: 'select', id: 'routing-sync', value: 'on', options: [{ value: 'on' }, { value: 'off' }] }],
        },
      },
      { status: 200, jsonContains: { ok: true } },
      {
        status: 200,
        jsonContains: {
          rows: [
            { id: 'exhausted', icon: 'arrow-up-s-line', actions: [{ id: 'exhausted-toggle', label: '▴' }] },
            { id: 'exhausted-0' },
          ],
        },
      },
      { status: 200, jsonContains: { ok: true, synced: true } },
      { status: 200, jsonContains: { ok: true } },
      { status: 200, jsonContains: { controls: [{ id: 'routing-sync', value: 'off' }] } },
    ],
    files: {
      'project/.opencode/.modelselect-cache/routing-sync.json': { json: { sync: false } },
    },
  },
};
