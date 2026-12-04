'use strict';

module.exports = {
  id: 'action-v2/output-newline-rejected',
  component: 'action-v2',
  title: 'a newline-bearing output value is rejected instead of corrupting GITHUB_OUTPUT',
  world: {
    files: {
      'data/model-config.json': {
        'task-types': {
          review: { go: 'opencode-go/go-model', free: 'opencode/free-model' },
        },
      },
    },
  },
  env: {
    'INPUT_TIER': 'free',
    // Explicit model with an injected newline: writeOutputs must refuse it.
    'INPUT_MODEL': 'opencode/free-model\nEVIL=1',
  },
  expect: {
    exit: 1,
    stderr: 'must not contain a newline',
    outputs: {},
  },
};
