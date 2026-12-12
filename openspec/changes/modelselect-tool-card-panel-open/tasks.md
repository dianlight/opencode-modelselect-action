# Tasks

## 1. Card action and context

- [ ] 1.1 Declare the `card.open` panel action in `openchamber-modelselect/package.json`, and verify the manifest test accepts the canary surface.
- [ ] 1.2 Add the panel action to the modelselect tool card with current task type and tier in `plugin/src/v2.js`, and verify the tool fixture contains both context fields.
- [ ] 1.3 Read that context in the panel through the existing session context path, and verify the panel opens on the model view without preselecting a different model.

## 2. Fallback and verification

- [ ] 2.1 Omit the action gracefully on hosts without `card.open`, and verify the card still renders with unchanged fields.
- [ ] 2.2 Prove the action sends no prompt and writes no override, anchor or pick, and verify the no-side-effect test passes.
- [ ] 2.3 Add a sim scenario for the card action and older-host fallback, and verify `npm run sim` passes.
- [ ] 2.4 Rebuild the extension bundle, and verify `bun run check`, `bun run test` and the bundle staleness check pass.
