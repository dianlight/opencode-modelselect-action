'use strict';

/**
 * The host runs extension actions only once the app is ready (OpenChamber
 * >= 2.8.2). An action that arrives as the very first request after the
 * service starts must be handled exactly once, with no OpenCode port guess or
 * forced reload behind it.
 */

module.exports = {
  id: 'service/action-during-startup-once',
  component: 'service',
  title: 'an action arriving during app startup runs once and never guesses a port',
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
    // The action is the first request: no status read warmed the app before it.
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
      { status: 200, jsonContains: { ok: true } },
      { status: 200, jsonContains: { rows: [{ id: 'chain-1', label: 'opencode-go/gemini-4-argon' }] } },
      { status: 400, jsonContains: { message: "Unknown control 'config-reload'." } },
      { status: 200, jsonContains: { ok: true } },
    ],
    files: {
      'home/.config/opencode/opencode.jsonc': { contains: '"tier": "free"' },
    },
  },
};
