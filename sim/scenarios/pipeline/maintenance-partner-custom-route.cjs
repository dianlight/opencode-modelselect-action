'use strict';

// Console-connected partner models are candidates alongside Zen and Go: the
// custom inference route (/inference/custom/<conn_id>) is a routable wire
// protocol, and every partner ref publishes its own endpoint entry so a bare
// id shared with an engine model never collides. The paid partner has no api
// block, so its route is built from the provider conn id.
const consoleModels = {
  opencode: {
    id: 'opencode',
    name: 'Personal / OpenCode',
    models: {
      'zen-free': {
        id: 'zen-free',
        name: 'Zen Free',
        type: 'chat',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        limit: { context: 128000, output: 8192 },
        api: { 'chat-completions': { base_url: 'https://opencode.ai/inference/openai/v1' } },
      },
    },
  },
  'opencode-go': { id: 'opencode-go', name: 'OpenCode Go', models: {} },
  'console-openrouter': {
    id: 'console-openrouter',
    name: 'Personal / OpenRouter',
    models: {
      'alpha/foo': {
        id: 'alpha/foo',
        name: 'Foo',
        type: 'chat',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        api: {
          'chat-completions': {
            base_url: 'https://opencode.ai/inference/custom/conn_sim',
          },
        },
      },
      'beta/bar': {
        id: 'beta/bar',
        name: 'Bar',
        type: 'chat',
        cost: { text: { input: { price: 3 }, output: { price: 4 } } },
      },
    },
  },
};
const scores = 'model,code_completion\nzen-free,70.0\ngo-paid,80.0\nfoo,90.0\nbar,85.0\n';

module.exports = {
  id: 'pipeline/maintenance-partner-custom-route',
  component: 'pipeline',
  kind: 'maintenance',
  title: 'maintenance ranks partner models and publishes their custom inference route',
  net: [
    { match: 'console/api/v1/models', body: consoleModels },
    {
      match: 'zen/v1/models',
      body: {
        data: [
          { id: 'zen-free', cost: { text: { input: { price: 0 }, output: { price: 0 } } } },
        ],
      },
    },
    {
      match: 'zen/go/v1/models',
      body: {
        data: [
          { id: 'go-paid', cost: { text: { input: { price: 1 }, output: { price: 2 } } } },
        ],
      },
    },
    { match: 'docs/it/zen', fail: true },
    { match: 'docs/go', fail: true },
    { match: 'models.dev', fail: true },
    { match: 'LiveBench/LiveBench/main/changelog.md', body: '### 2026-01-15\n' },
    { match: 'livebench.ai/table_', body: scores },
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
      'pipeline/data/go_models.json': { data: [] },
      'pipeline/data/livebench.json': { models: {} },
    },
  },
  env: { OPENCODE_API_KEY: 'sim-console-token' },
  expectFiles: ['data/model-config.json', 'data/model-registry-v2.json'],
  expect: {
    driverExit: 0,
    files: {
      'pipeline/data/model-config.json': {
        jsonContains: {
          endpoints: {
            'openrouter/alpha/foo': 'custom',
            'openrouter/beta/bar': 'custom',
          },
          endpoint_paths: {
            'openrouter/alpha/foo': '/inference/custom/conn_sim',
            'openrouter/beta/bar': '/inference/custom/console-openrouter',
          },
        },
        contains: '"openrouter/alpha/foo"',
      },
      'pipeline/data/model-registry-v2.json': {
        contains: '"provider": "openrouter"',
      },
    },
  },
};
