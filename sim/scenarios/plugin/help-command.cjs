'use strict';

module.exports = {
  id: 'plugin/help-command',
  component: 'plugin',
  title: 'help is delivered synthetically and lists recorder issue syntax',
  options: { announce: 'off' },
  steps: [
    { command: 'modelselect help', with: { sessionID: 's1' } },
  ],
  expect: {
    plugin: {
      syntheticContains: '/modelselect recorder done [notes] [--issue]',
      syntheticCount: 1,
    },
  },
};
