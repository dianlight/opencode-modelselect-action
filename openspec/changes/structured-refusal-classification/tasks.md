# Tasks

## 1. Explicit refusal classification

- [x] 1.1 Add explicit content-filter detection ahead of free-quota, paid-limit and invalid-request classification in `core/failover.js` and `core/free-quota.js` and vendored copies, gated on OpenCode `>=2.5.1` (unknown version keeps the inferred fallback), and verify the unit test with an OpenCode 2.5.1 result fixture passes.
- [x] 1.2 Keep inferred (structural/prose) refusal classification as a compatibility fallback in `plugin/src/proxy.js` and `core/free-quota.js` for servers below 2.5.1 or with unknown version, on the failure path only and never on a 2xx success body, and verify the replay test keeps a normal answer that merely discusses refusal evidence on a 2.5.1+ server.
- [x] 1.3 Record `explicit` or `inferred` as the refusal source in status without storing response bodies, and verify the status test asserts both source values and no body fields.

## 2. Flow, sim and bundle integrity

- [x] 2.1 Update `docs/routing-flow.md` with the explicit (`>=2.5.1`), omitted-evidence, and older/unknown-version inferred refusal branches, and verify both the new gate and the fallback appear in the diff.
- [ ] 2.2 Add sim scenarios for explicit refusal, explicit refusal with evidence omitted, prose-only normal answer on a 2.5.1+ server, inferred refusal on an older/unknown-version server, and explicit-over-paid-limit precedence, and verify `npm run sim` passes.
- [ ] 2.3 Regenerate vendored core copies and plugin bundles, and verify `mise run build-core-check` and the extension staleness check pass.
- [ ] 2.4 Run plugin and extension checks, and verify `npm test`, `bun run check` and `bun run test` pass.
