'use strict';

/**
 * Two concurrent sessions on the SAME virtual id with different wire
 * protocols. The catalog entry's `api` is process-global, so session s2 must
 * not re-point it while s1's route is still being resolved — otherwise s1
 * dispatches on s2's protocol, gets ModelProtocolUnsupported and fail-softs
 * off its own anchor for nothing.
 *
 * Steps: s1 turns on a Responses pick; s2's turn is launched (`start`) and
 * left to run as far as it can; a probe then snapshots the shared entry
 * before s1 dispatches. The mutex must show as `pendingStarts: 1` with s1's
 * protocol still applied. After s1's `http.request` hands the lock over, s2
 * completes and both dispatches carry their own endpoint.
 */

const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const now = Date.now();

module.exports = {
  id: 'plugin/virtual-dispatch-mutex',
  component: 'plugin',
  title: 'two concurrent sessions on one virtual id keep their own wire protocol',
  seed: {
    files: {
      '.opencode/.modelselect-cache/model-config-cache.json': {
        fetchedAt: now,
        config: {
          'task-types': {
            review: { go: 'opencode/gc', free: 'opencode/muse-spark-1.3-contributor-free' },
            docs: { go: 'opencode/gc', free: 'opencode/plain-free' },
          },
          endpoints: {
            'muse-spark-1.3-contributor-free': 'responses',
            'plain-free': 'chat',
          },
        },
      },
      '.opencode/.modelselect-cache/provider-catalog-cache.json': {
        fetchedAt: now,
        catalog: {
          models: [
            { provider: 'opencode', id: 'muse-spark-1.3-contributor-free', canonical: 'muse-spark-1.3-contributor-free', blended_cost: 0, context: 200000 },
            { provider: 'opencode', id: 'plain-free', canonical: 'plain-free', blended_cost: 0, context: 200000 },
            { provider: 'opencode', id: 'gc', canonical: 'gc', blended_cost: 0.1, context: 200000 },
          ],
        },
      },
    },
  },
  options: {
    tier: 'free',
    taskType: 'auto',
    // Per-session picks without a config rewrite: the agent tag selects the
    // task type, so s1 resolves Responses and s2 resolves chat.
    agentTaskMap: { review: 'review', docs: 'docs' },
  },
  steps: [
    { hook: 'context', with: { sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] } },
    // s2 starts its own turn on the same anchor. It may block on the
    // dispatch mutex, so it is launched instead of awaited.
    { start: true, hook: 'context', with: { sessionID: 's2', agent: 'docs', model: VIRTUAL, messages: [] } },
    { delay: 200 },
    { probe: 's1Route' },
    {
      hook: 'http.request',
      with: {
        sessionID: 's1',
        model: VIRTUAL,
        requestBody: { model: 'auto-free-first', input: [] },
      },
    },
    { awaitPending: true },
    { probe: 'afterHandoff' },
    {
      hook: 'http.request',
      with: {
        sessionID: 's2',
        model: VIRTUAL,
        requestBody: { model: 'auto-free-first', messages: [] },
      },
    },
    { probe: 's2Route' },
  ],
  expect: {
    plugin: {
      noSwitch: true,
      httpStepCount: 2,
      virtualApiProbes: {
        s1Route: {
          pendingStarts: 1,
          api: { id: 'muse-spark-1.3-contributor-free', type: 'aisdk', package: '@ai-sdk/openai' },
        },
        afterHandoff: {
          pendingStarts: 0,
          api: { id: 'plain-free', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        },
        s2Route: {
          pendingStarts: 0,
          api: { id: 'plain-free', type: 'aisdk', package: '@ai-sdk/openai-compatible' },
        },
      },
    },
  },
};
