'use strict';

module.exports = {
  id: 'pipeline/plugin-canary-version',
  component: 'pipeline',
  kind: 'script',
  title: 'plugin_canary_version.js computes next daily canary version',
  world: {
    files: {
      'plugin/package.json': { version: '1.2.0', name: '@dianlight/opencode-modelselect-plugin' },
    },
  },
  script: {
    command: 'node',
    args: ['${ROOT}/scripts/plugin_canary_version.js'],
    cwd: '${WORKDIR}',
    env: {
      CANARY_DATE: '20261202',
      CANARY_VERSIONS_JSON: JSON.stringify([
        '1.1.0-canary.20261202.1',
        '1.2.0-canary.20261202.1',
        '1.2.0-canary.20261202.2',
        '1.2.0-canary.20261201.5',
      ]),
    },
  },
  expect: {
    exit: 0,
    stdoutMatches: '^1\\.2\\.0-canary\\.20261202\\.3\\s*$',
  },
};
