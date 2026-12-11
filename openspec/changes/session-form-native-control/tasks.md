# Tasks

## 1. Native form bridge

- [ ] 1.1 Expose `session.form` list, read, answer and cancel through `plugin/src/v2.js`, and verify a native-schema fixture reaches the service unchanged.
- [ ] 1.2 Normalize native fields into the existing `computeFormValues` contract, and verify renamed-key and conditional-field tests pass.
- [ ] 1.3 Use the authoritative schema in `openchamber-modelselect/service/src/main.js` when the surface exists, and verify the event path still answers on older hosts.

## 2. Policy and regression

- [ ] 2.1 Preserve default-off form control, one-shot answers and no-page behavior, and verify the existing permission and page tests pass.
- [ ] 2.2 Add a sim scenario for native form read and fallback, and verify `npm run sim` passes.
- [ ] 2.3 Rebuild the extension bundle, and verify `bun run check`, `bun run test` and the bundle staleness check pass.
