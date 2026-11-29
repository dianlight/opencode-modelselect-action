'use strict';

module.exports = {
  id: 'plugin/virtual-provider-registered',
  component: 'plugin',
  title: 'the virtual modelselect provider registers both preferences and the small anchor',
  steps: [],
  expect: {
    plugin: {
      addedIncludes: 'modelselect',
      catalogHas: 'modelselect',
      virtualCount: 3,
      virtualModelsInclude: 'auto-small',
    },
  },
};
