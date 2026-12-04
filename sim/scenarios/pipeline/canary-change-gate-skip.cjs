'use strict';
// Requirement: canary release is produced ONLY IF there are changes from the
// previous release. No changes since last release => skip=true (no canary).
module.exports = {
  id: 'pipeline/canary-change-gate-skip',
  component: 'pipeline',
  kind: 'script',
  title: 'canary_change_gate skips canary when nothing changed since last release',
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
      // Previous release exists; plugin tree unchanged since it.
      CANARY_GATE_INPUT_JSON: JSON.stringify({
        baseTag: 'plugin-v1.2.0',
        changedSinceLastRelease: false,
      }),
    },
  },
  expect: {
    exit: 0,
    stdoutMatches: '^skip=true\\s*$',
  },
};
