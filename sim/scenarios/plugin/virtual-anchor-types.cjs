'use strict';

module.exports = {
  id: 'plugin/virtual-anchor-types',
  component: 'plugin',
  title: 'specialized task types register as virtual anchors',
  steps: [],
  expect: {
    plugin: {
      addedIncludes: 'modelselect',
      catalogHas: 'modelselect',
      virtualCount: 14,
      virtualModelsInclude: 'auto-rosetta',
    },
  },
};
