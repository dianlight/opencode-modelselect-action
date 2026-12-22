'use strict';

module.exports = {
  id: 'plugin/virtual-provider-registered',
  component: 'plugin',
  title: 'the virtual modelselect provider registers legacy anchors and auto-rosetta',
  steps: [],
  expect: {
    plugin: {
      addedIncludes: 'modelselect',
      catalogHas: 'modelselect',
      virtualCount: 14,
      virtualModelsInclude: 'auto-rosetta',
      virtualModelsHaveLimit: true,
    },
  },
};
