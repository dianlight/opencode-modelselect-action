'use strict';

module.exports = {
  id: 'panel/phone-panel',
  component: 'panel',
  title: 'the settings panel uses the touch layout on a phone',
  ops: [{
    op: 'ready',
    sessionID: 'ses_phone',
    device: {
      formFactor: 'phone',
      pointer: 'coarse',
      insets: { top: 12, right: 4, bottom: 24, left: 4 },
      keyboard: 0,
    },
  }],
  expect: {
    text: [/Save plugin settings/, /Editing: @dianlight\/opencode-modelselect-plugin/],
    shellClass: 'mp-phone',
    noResize: true,
  },
};
