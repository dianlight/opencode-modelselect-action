# Tasks

## 1. Divergence detection and anchor restore

- [x] 1.1 Add a helper that detects anchor divergence (rosetta auto-origin active, host model concrete and not virtual, auto-origin `concrete` absent or different) and verify with unit tests: true for the observed external-switch state, false for a normal rosetta session and for a session modelselect itself landed
- [x] 1.2 In `forceFailoverRetry`, reconcile a divergent session by switching back to `modelselect/<origin>` before retrying, and verify a test asserts `switchModel` was called with the anchor and the retry stays virtual (proxy dispatch)
- [x] 1.3 Keep ordinary rosetta failover unchanged and verify a regression test asserts no concrete `switchModel` happens while the session still owns its anchor

## 2. Concrete last resort and truthful reporting

- [x] 2.1 When the anchor restore throws, switch once to the resolved next candidate, call `persistAutoFailSoft`, write status with `anchor: null`, and verify a test asserts the concrete switch plus `concrete`/`pendingReturn` provenance
- [x] 2.2 Add a per-episode reconciliation guard (one anchor restore and one concrete switch, cleared on the next prompt) and verify a test where the host keeps switching back stays bounded by the attempt cap
- [x] 2.3 Emit `using <ref>` only when the anchor was restored or the concrete switch landed, and verify a test asserts no using clause on an unreconciled report
- [x] 2.4 Verify the next prompt returns to the rosetta anchor after the landed fallback turn (prompt-boundary restore test)

## 3. Simulator and documentation

- [x] 3.1 Add a plugin sim scenario (with fixture) reproducing an external concrete model switch followed by repeated 429 retries, and verify `npm run sim` passes and the scenario fails without the fix
- [x] 3.2 Update `docs/routing-flow.md` with the reconciliation branch (current and target schema, evidence markers) and verify it names the external-switch path

## 4. Integration verification

- [x] 4.1 Run `node --check` on the changed plugin file, the plugin test suite, `npm run sim`, and `mise run build-core-check`; verify all pass and record the results

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
