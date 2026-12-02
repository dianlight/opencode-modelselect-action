'use strict';

module.exports = {
  id: 'action/stale-fallback-soft-fail',
  component: 'action',
  title: 'stale fallback-model is warned and ignored when the task has a ranked model',
  world: { files: { 'model-config.json': { copy: 'action-config-basic.json' } } },
  env: {
    'INPUT_TASK-TYPE': 'pr-review',
    'INPUT_TIER': 'free',
    'INPUT_FALLBACK-MODEL': 'opencode/ghost-retired-free',
    'INPUT_CONFIG-PATH': '{{root}}/model-config.json',
    'INPUT_CONFIG-URL': '',
  },
  expect: {
    exit: 0,
    outputs: { model: 'opencode/model-b-free' },
  },
};
