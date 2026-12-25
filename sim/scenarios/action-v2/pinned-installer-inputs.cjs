'use strict';

module.exports = {
  id: 'action-v2/pinned-installer-inputs',
  component: 'action-v2',
  title: 'v2 action accepts pinned-installer inputs and keeps an existing v2 binary (no unpinned download)',
  world: {
    net: [
      { match: '/releases/download/', replies: [{ status: 500, body: 'installer must not be called' }] },
    ],
  },
  env: {
    'INPUT_MODEL': 'opencode/free-model',
    'INPUT_OPENCODE-VERSION': 'v2.6.7',
    'INPUT_OPENCODE-RELEASE-BASE-URL': '{{net}}/releases/download/v2.6.7',
    'INPUT_OPENCODE-SUMS-URL': '{{net}}/releases/download/v2.6.7/SHA256SUMS',
  },
  expect: {
    exit: 0,
    outputs: { model: 'opencode/free-model' },
    files: {
      'opencode-args.txt': { contains: 'run\n--model\nopencode/free-model\n--auto' },
    },
  },
};
