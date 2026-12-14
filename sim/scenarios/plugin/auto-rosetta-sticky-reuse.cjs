'use strict';

// Rosetta sticky: later turns reuse the pinned upstream instead of
// re-resolving (and switching) every turn, and the +rosetta-sticky
// source tag must not accumulate across reuse turns. Only a failure
// moves it, with a chat failover report.
const VIRTUAL = { providerID: 'modelselect', id: 'auto-rosetta' };

module.exports = {
  id: 'plugin/auto-rosetta-sticky-reuse',
  component: 'plugin',
  title: 'auto-rosetta keeps its pinned upstream across turns',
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
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    {
      hook: 'http.request',
      with: { sessionID: 's1', model: VIRTUAL, requestBody: JSON.stringify({ model: 'auto-rosetta', input: [] }) },
    },
  ],
  expect: {
    plugin: {
      headers: { 'x-modelselect-model': 'b', 'x-modelselect-provider': 'f', 'x-modelselect-virtual': 'auto-rosetta' },
      noSwitch: true,
      statusSourceContains: 'rosetta-sticky',
      statusSourceNotContains: 'rosetta-sticky+rosetta-sticky',
    },
  },
};
