# Tasks

## 1. Reset-aware quota classification

- [ ] 1.1 Add Claude Agent plan-limit detection and reset-time parsing to `core/free-quota.js`, and verify a unit test passes for a 429/plan-limit payload that returns a bounded reset TTL.
- [ ] 1.2 Thread the parsed reset TTL through `core/failover.js` decision output, and verify a decision test passes showing `kind=paid-limit` (or quota kind) with the reset-derived latch window.
- [ ] 1.3 Regenerate vendored core copies after the `core/` edit, and verify `mise run build-core-check` passes.

## 2. Proxy/plugin latch application

- [ ] 2.1 Apply the decision-provided TTL in `plugin/src/proxy.js` and `plugin/src/v2.js` instead of fixed local constants when present, and verify an integration-style test records the expected `until` window.
- [ ] 2.2 Record reset metadata (`resetAt`/`retryAfterMs`/clamped) in status/exclusion logs without storing response bodies, and verify the status/log test asserts no body field.

## 3. Flow, sim, and regression coverage

- [ ] 3.1 Update `docs/routing-flow.md` with current and target evidence-marked plan-limit reset branches, and verify the diff includes both schemas.
- [ ] 3.2 Add a sim scenario covering plan-limit quota with reset, plan-limit quota without reset (fixed-TTL fallback), and no same-ref retry before reset, and verify `npm run sim` passes.
- [ ] 3.3 Run `node --check github-action/src/index.js`, `npm test`, extension `bun run check`, `bun run test`, and rebuild extension bundles if shared core changed; verify all pass.
