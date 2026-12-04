'use strict';

module.exports = {
  id: 'pipeline/maintenance-unroutable-defaults',
  component: 'pipeline',
  kind: 'maintenance',
  title: 'maintenance never publishes unscored hard-coded default model ids',
  net: [
    { match: 'zen/v1/models', body: { data: [{ id: 'nemotron-3-ultra-free' }] } },
    { match: 'zen/go/v1/models', body: { data: [{ id: 'deepseek-v4-pro' }] } },
    { match: 'docs/it/zen', fail: true },
    { match: 'docs/go', fail: true },
    { match: 'models.dev', fail: true },
    { match: 'LiveBench/LiveBench/main/changelog.md', body: '### 2026-01-15\n' },
    { match: 'livebench.ai/table_', body: 'model,code_completion\n' },
    { match: 'livebench.ai/', fail: true },
    { match: 'api.github.com', fail: true },
    { match: 'raw.githubusercontent.com', fail: true },
  ],
  world: {
    files: {
      'pipeline/config/task-types.yaml':
        'task_types:\n  - id: review\n    name: review\n    label: Review\n    description: Review work.\n    think: high\nfree_first_threshold_pct: 5\n',
      'pipeline/config/providers.yaml': { copy: 'providers-minimal.yaml' },
      'pipeline/config/model-scores.yaml': { copy: 'model-scores-empty.yaml' },
      'pipeline/config/model-capabilities.yaml': { copy: 'model-capabilities-minimal.yaml' },
      'pipeline/data/zen_models.json': { all: [] },
      'pipeline/data/go_models.json': { data: [] },
      'pipeline/data/livebench.json': { models: {} },
    },
  },
  expectFiles: ['data/model-config.json', 'data/model-config-v2.json'],
  expect: {
    driverExit: 0,
    files: {
      'pipeline/data/model-config.json': {
        contains: '"task-types"',
        notContains: 'nemotron-3-ultra-free',
      },
      'pipeline/data/model-config-v2.json': {
        notContains: 'nemotron-3-ultra-free',
      },
    },
  },
};
