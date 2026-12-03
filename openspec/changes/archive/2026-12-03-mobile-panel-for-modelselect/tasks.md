# Tasks

## 1. Manifest and release metadata

- [x] 1.1 Add `panel.mobile: true`, raise `engines.openchamber` to `>=2.8.1`, bump the extension version to `1.3.0`, and verify `test/manifest.test.cjs` asserts both the opt-in and the floor while `bun run test` passes.

## 2. Phone-aware panel frame

- [x] 2.1 Read `ready.device` in `panel/src/main.js`, apply a phone class when `formFactor === 'phone'`, skip `fitHeight` on the phone and add scoped touch/safe-area CSS in `panel/src/dom.js`; rebuild `panel/main.js` and verify `test/panel-frame.test.cjs` covers a phone `ready` snapshot.

## 3. Sim coverage

- [x] 3.1 Add a device input to `sim/adapters/panel.cjs` and a `sim/scenarios/panel/phone-panel.cjs` scenario that asserts the phone class renders, and verify `npm run sim` passes.

## 4. Docs and final validation

- [x] 4.1 Update `README.md` to list the phone as a supported panel surface, replace the stale note that the mobile app loads no extensions and document the phone layout; verify the statements match the manifest.
- [x] 4.2 Run `bun run check`, `bun run test`, `npm run sim` and `openspec validate mobile-panel-for-modelselect`, and verify all four pass with no stale bundle.
