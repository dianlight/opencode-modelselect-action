# Tasks

## 1. Canonical quota payload

- [ ] 1.1 Add one quota payload builder in `openchamber-modelselect/service/src/quota.js` that prefers live Go meters and falls back to the plugin snapshot with a source field, and verify both fixtures pass.
- [ ] 1.2 Make `view.js` derive allowance, bar, reset and tooltip text from that payload, and verify the shared-dollar explanation appears exactly once.
- [ ] 1.3 Hide the allowance row when neither source has an allowance, and verify the row-cap test still passes.

## 2. Docs, sim and bundle

- [ ] 2.1 Document the canonical quota payload and snapshot fallback in the extension README, and verify the documented endpoint fields match the code.
- [ ] 2.2 Add a sim scenario for live, snapshot and absent allowance data, and verify `npm run sim` passes.
- [ ] 2.3 Rebuild the extension bundle, and verify `bun run check`, `bun run test` and the bundle staleness check pass.
