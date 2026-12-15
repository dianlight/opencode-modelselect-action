'use strict';

/**
 * The host runs extension actions only once the app is ready (OpenChamber
 * >= 2.8.2). This scenario pins the service side of that boundary: when the
 * model-pick action's backend (`GET /pick`) is the very first request after a
 * cold start, it answers once from the status file, with no OpenCode port
 * guess or forced reload behind it. The direct status controls that follow are
 * the cold-service control.
 *
 * It does not pin the host gate itself: "zero action executions before
 * readiness" is OpenChamber behavior, and the sim has no background-entry
 * adapter or host action dispatcher to simulate it.
 */

module.exports = {
  id: 'service/action-during-startup-once',
  component: 'service',
  title: 'the model-pick action answers once on a cold start and never guesses a port',
  fixture: {
    status: {
      taskType: 'generic',
      tier: 'go',
      model: 'opencode-go/gpt-5.6-luna',
      anchor: 'modelselect/auto-go-first',
      think: 'medium',
    },
  },
  steps: [
    // The action's backend is the first request: no status read warmed the app before it.
    { method: 'GET', path: '/pick', query: { directory: '{{project}}', session: 'ses_test' } },
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'models-toggle' } },
    // One toggle leaves the list open; a second (duplicate) run would close it.
    { method: 'GET', path: '/status', query: { directory: '{{project}}', sessionId: 'ses_test' } },
    // The forced-reload control is gone: no port guess, no defensive reload.
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'config-reload' } },
    // A config-writing action answers without a reload field.
    { method: 'POST', path: '/status', query: { directory: '{{project}}' }, body: { id: 'tier', value: 'free' } },
  ],
  expect: {
    http: [
      {
        status: 200,
        jsonContains: {
          text: 'generic · go · opencode-go/gpt-5.6-luna · Medium · 1m ago',
          taskType: 'generic',
          tier: 'go',
          model: 'opencode-go/gpt-5.6-luna',
        },
      },
      { status: 200, jsonContains: { ok: true } },
      { status: 200, jsonContains: { rows: [{ id: 'chain-1', label: '#1 opencode-go/gemini-4-argon' }] } },
      { status: 400, jsonContains: { message: "Unknown control 'config-reload'." } },
      { status: 200, jsonContains: { ok: true } },
    ],
    files: {
      'home/.config/opencode/opencode.jsonc': { contains: '"tier": "free"' },
    },
  },
};
