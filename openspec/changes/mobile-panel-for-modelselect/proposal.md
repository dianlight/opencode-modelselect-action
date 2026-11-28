# Proposal

## Why

OpenChamber 2.8.1 loads extensions on the phone: Work Status sections and other
narrow frames work there, and a panel opts in with `panel.mobile: true`. The
modelselect settings panel is desktop-only today, so phone users cannot reach
the tier, model and routing controls it exposes. The frame is also laid out for
a desktop pane and must follow `ready.device` on a ~360px touch screen.

## What Changes

- Set `panel.mobile: true` in the extension manifest and raise the extension's
  OpenChamber floor to `>=2.8.1`.
- Read `ready.device` in the panel and switch to a phone layout when
  `formFactor === 'phone'`: larger tap targets, wrapped rows and safe-area
  padding, reusing the existing three tabs and service requests.
- Cover the opt-in and a phone `ready` snapshot with manifest and panel-frame
  tests plus a sim scenario; rebuild the committed panel bundle.
- Update the README's supported surfaces and the stale note about mobile.

## Out of Scope

- New actions, commands, blocks, capabilities or file grants.
- Changes to the local service: the phone connects to the same server-side
  service that already owns config I/O.
- Changes to model selection, routing sync or quota logic.
- Voice input, speech recognition or microphone support.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.1-canary.20261126.32`.
- Stable: OpenChamber `>=2.8.1`.
- The repo already pins stable `@openchamber/sdk` `2.8.1`; no canary bump is
  needed.

## Capabilities

### New Capabilities

- `mobile-panel`: phone opt-in and the layout it needs.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/package.json`, `panel/src/main.js`,
  `panel/src/dom.js`, rebuilt `panel/main.js`.
- `openchamber-modelselect/test/manifest.test.cjs`,
  `openchamber-modelselect/test/panel-frame.test.cjs`, `sim/adapters/panel.cjs`,
  a new `sim/scenarios/panel/phone-panel.cjs`.
- `openchamber-modelselect/README.md`.
