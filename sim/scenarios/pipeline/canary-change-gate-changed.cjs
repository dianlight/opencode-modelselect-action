'use strict';
// Requirement: canary release is produced ONLY IF there are changes from the
// previous release. Changes since last release => skip=false (canary produced).
module.exports = {
  id: 'pipeline/canary-change-gate-changed',
  component: 'pipeline',
  kind: 'script',
  title: 'canary_change_gate allows canary when plugin tree changed since last release',
  world: {
    files: {
      'plugin/package.json': { version: '1.2.0', name: '@dianlight/opencode-modelselect-plugin' },
    },
  },
  script: {
    command: 'node',
    args: ['${ROOT}/scripts/canary_change_gate.js'],
    cwd: '${WORKDIR}',
    env: {
      // Previous release exists; plugin tree differs from it. Baseline may be
      // a stable `plugin-v*` OR a canary `plugin-canary-v*` (either channel).
      CANARY_GATE_INPUT_JSON: JSON.stringify({
        baseTag: 'plugin-canary-v1.2.0-canary.20261202.1',
        changedSinceLastRelease: true,
      }),
    },
  },
  expect: {
    exit: 0,
    stdoutMatches: '^skip=false\\s*$',
  },
};
