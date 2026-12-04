'use strict';

module.exports = {
  id: 'action/output-newline-rejected',
  component: 'action',
  title: 'a newline-bearing model id is rejected instead of corrupting GITHUB_OUTPUT',
  world: {
    files: {
      // JSON allows a literal newline escape inside the model id — the
      // selector must refuse to write it as a `name=value` output line.
      'model-config.json': {
        'task-types': {
          'pr-review': { go: 'opencode-go/model-a', free: 'opencode/model-b-free\nINJECTED=1' },
        },
      },
    },
  },
  env: {
    'INPUT_TASK-TYPE': 'PR-REVIEW',
    'INPUT_TIER': 'free',
    'INPUT_CONFIG-PATH': '{{root}}/model-config.json',
    'INPUT_CONFIG-URL': '',
  },
  expect: {
    exit: 1,
    stderr: 'must not contain a newline',
  },
};
