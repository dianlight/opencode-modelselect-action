'use strict';
// No previous release tag at all => no baseline => produce the first canary
// (there cannot be "changes from previous release" to compare against, but a
// first canary must still be allowed; conversely nothing can prove "no change"
// so we must not silently skip).
module.exports = {
  id: 'pipeline/canary-change-gate-no-baseline',
  component: 'pipeline',
  kind: 'script',
  title: 'canary_change_gate allows first canary when no previous release tag exists',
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
      CANARY_GATE_INPUT_JSON: JSON.stringify({ baseTag: '', changedSinceLastRelease: false }),
    },
  },
  expect: {
    exit: 0,
    stdoutMatches: '^skip=false\\s*$',
  },
};
