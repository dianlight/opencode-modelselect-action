'use strict';

module.exports = {
  id: 'action-v2/decision-model-forwarded',
  component: 'action-v2',
  title: 'the decision-model input reaches the plugin options',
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
    'INPUT_TIER': 'free',
    'INPUT_TASK-TYPE': 'review',
    'INPUT_DECISION-MODEL': 'jev-1.13-free',
  },
  expect: {
    exit: 0,
    outputs: { model: 'opencode/free-model' },
    files: {
      'home/.config/opencode/opencode.json': {
        jsonContains: { plugins: [{ options: { decisionModel: 'jev-1.13-free' } }] },
      },
    },
  },
};
