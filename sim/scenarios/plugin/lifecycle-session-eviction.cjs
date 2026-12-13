'use strict';

/**
 * P7 lifecycle: a session `deleted` event evicts every session-keyed map
 * in the setup closure. Observable behavior: after eviction the prompt
 * hook no longer treats the session as virtual (no announce line), and a
 * fresh context turn re-marks it and routing/announce resume. Before the
 * fix there was no deleted hook at all, so the dead session's state
 * (prompts, picks, tried refs, arms) leaked for the instance's life.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

module.exports = {
  id: 'plugin/lifecycle-session-eviction',
  component: 'plugin',
  title: 'session deleted event evicts session state; re-marked session routes again',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: Date.now(),
        config: { 'task-types': { review: { go: 'g/a', free: 'f/b' } } },
      },
    },
  },
  options: { tier: 'free', taskType: 'review' },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff' } },
    { hook: 'deleted', with: { sessionID: 's1' } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff after delete' } },
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    { hook: 'prompt', with: { sessionID: 's1', prompt: 'review this diff again' } },
    {
      hook: 'http.request',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        requestBody: { model: 'auto-free-first', messages: [] },
      },
    },
  ],
  expect: {
    plugin: {
      noSwitch: true,
      switchedCount: 0,
      syntheticCount: 2,
      httpStepCount: 1,
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'f' },
      requestBodyModel: 'b',
    },
  },
};
