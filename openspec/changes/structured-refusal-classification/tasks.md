# Tasks

## 1. Explicit refusal classification

- [ ] 1.1 Add explicit content-filter detection ahead of quota classification in `core/failover.js` and vendored copies, and verify the unit test with an OpenCode 2.5.1 result fixture passes.
- [ ] 1.2 Keep prose sniffing as a compatibility fallback in `plugin/src/proxy.js`, and verify the replay test keeps a normal answer that merely discusses refusal evidence.
- [ ] 1.3 Record `explicit` or `inferred` as the refusal source in status without storing response bodies, and verify the status test asserts no body fields.

## 2. Flow, sim and bundle integrity

- [ ] 2.1 Update `docs/routing-flow.md` with current and target evidence-marked refusal branches, and verify both schemas appear in the diff.
- [ ] 2.2 Add a sim scenario for explicit refusal, prose-only refusal and paid-limit precedence, and verify `npm run sim` passes.
- [ ] 2.3 Regenerate vendored core copies and plugin bundles, and verify `mise run build-core-check` and the extension staleness check pass.
- [ ] 2.4 Run plugin and extension checks, and verify `npm test`, `bun run check` and `bun run test` pass.
