'use strict';

module.exports = {
  id: 'action-v2/tier-empty-no-token',
  component: 'action-v2',
  title: 'an empty tier without a token selects free instead of failing on auto',
  world: {
    files: {
      'data/model-config.json': {
        'task-types': {
          review: {
            go: 'opencode-go/go-model',
            free: 'opencode/free-model',
            free_ranked: [{ model: 'opencode/free-model', score: 90, blended_cost: 1 }],
          },
        },
      },
    },
  },
  env: {
    // No INPUT_TIER (the yml default is now empty) and the world strips
    // OPENCODE_API_KEY: the selector must resolve free, not hard-fail on
    // tier auto's token gate.
    'INPUT_TASK-TYPE': 'review',
  },
  expect: {
    exit: 0,
    outputs: { model: 'opencode/free-model' },
    files: {
      'home/.config/opencode/opencode.json': {
        jsonContains: { plugins: [{ options: { taskType: 'review' } }] },
      },
    },
  },
};
