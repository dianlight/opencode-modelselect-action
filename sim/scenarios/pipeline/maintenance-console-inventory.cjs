'use strict';

// The Console MCP can reject a workspace's OIDC token with 403 while the
// Console model list API accepts it. External providers must still reach the
// catalog and the generated docs from the REST inventory.
const consoleModels = {
  opencode: {
    id: 'opencode',
    name: 'Personal / OpenCode',
    models: { 'beam-free': { id: 'beam-free', name: 'Beam Free' } },
  },
  'opencode-go': {
    id: 'opencode-go',
    name: 'OpenCode Go',
    models: {},
  },
  'console-openrouter': {
    id: 'console-openrouter',
    name: 'Personal / OpenRouter',
    models: { 'baidu/ernie': { id: 'baidu/ernie', name: 'Ernie' } },
  },
};

module.exports = {
  id: 'pipeline/maintenance-console-inventory',
  component: 'pipeline',
  kind: 'maintenance',
  title: 'maintenance discovers external providers from the Console model list API',
  net: [
    { match: 'console/api/v1/models', body: consoleModels },
    { match: 'zen/v1/models', body: { data: [] } },
    { match: 'zen/go/v1/models', body: { data: [] } },
    { match: 'docs/it/zen', fail: true },
    { match: 'docs/go', fail: true },
    { match: 'models.dev', fail: true },
    { match: 'LiveBench/LiveBench/main/changelog.md', body: '### 2026-01-15\n' },
    { match: 'livebench.ai/table_', body: '' },
    { match: 'livebench.ai/', fail: true },
    { match: 'api.github.com', fail: true },
    { match: 'raw.githubusercontent.com', fail: true },
  ],
  world: {
    files: {
      'pipeline/config/task-types.yaml': { copy: 'task-types-minimal.yaml' },
      'pipeline/config/providers.yaml': { copy: 'providers-console.yaml' },
      'pipeline/config/model-scores.yaml': { copy: 'model-scores-empty.yaml' },
      'pipeline/config/model-capabilities.yaml': { copy: 'model-capabilities-minimal.yaml' },
      'pipeline/data/zen_models.json': { all: [] },
      'pipeline/data/go_models.json': [],
      'pipeline/data/livebench.json': { models: {} },
    },
  },
  env: { OPENCODE_API_KEY: 'sim-console-token' },
  expectFiles: ['data/provider-catalog.json', 'docs/providers.md', 'data/audit_results.json'],
  expect: {
    driverExit: 0,
    files: {
      'pipeline/data/provider-catalog.json': {
        jsonContains: {
          providers: { openrouter: { class: 'external' } },
          sources: { console: 'https://opencode.ai/console/api/v1/models' },
        },
        contains: '"provider": "openrouter"',
      },
      'pipeline/docs/providers.md': { contains: 'openrouter' },
      'pipeline/data/audit_results.json': {
        jsonContains: { provider_catalog: { console: true } },
      },
    },
  },
};
