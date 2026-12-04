'use strict';

module.exports = {
  id: 'service/status-session-prune',
  component: 'service',
  title: 'schedule wake prunes dead status/delivery files and keeps fresh ones',
  fixture: {
    files: {
      // 40 days old by updatedAt: a dead session's files must go on the
      // maintenance pass; the fixture's fresh ses_test status must stay.
      'project/.opencode/.modelselect-cache/status-ses_dead.json': {
        sessionID: 'ses_dead',
        model: 'opencode/old-free',
        updatedAt: 1600000000000,
      },
      'project/.opencode/.modelselect-cache/delivery-ses_dead.json': {
        sessionID: 'ses_dead',
        state: 'done',
        updatedAt: 1600000000000,
      },
    },
  },
  steps: [
    // Seed the project set (and the status scan cache) before the wake.
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
    { method: 'POST', path: '/schedule', body: { v: 1, requestId: 'req_sim', id: 'routing-refresh', at: 1730000000000 } },
    // Back-to-back poll: the shared scan still serves the fresh pick.
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
  ],
  expect: {
    http: [
      { status: 200, jsonContains: { rows: [{ id: 'model', value: 'opencode/zen-free' }] } },
      { status: 200, jsonContains: { ok: true, handled: true } },
      { status: 200, jsonContains: { rows: [{ id: 'model', value: 'opencode/zen-free' }] } },
    ],
    files: {
      'project/.opencode/.modelselect-cache/status-ses_dead.json': { exists: false },
      'project/.opencode/.modelselect-cache/delivery-ses_dead.json': { exists: false },
      'project/.opencode/.modelselect-cache/status-ses_test.json': { exists: true },
    },
  },
};
