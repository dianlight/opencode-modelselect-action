# Tasks

## 1. Specs and schema

- [x] 1.1 Add delta spec `specs/fluid-virtual-failover/spec.md` covering anchor restore-on-success, unified failover decision table, variant re-ranking on availability refresh, and status/report observability.
- [x] 1.2 Update `docs/routing-flow.md` with evidence-marked current gaps and target flow schema; include the observed beam-free variant flip evidence.

## 2. Tests and sim (red first)

- [x] 2.1 Add plugin/sim scenario: protocol fail-soft lands on real model, turn succeeds, next prompt restores virtual anchor before re-resolve.
- [x] 2.2 Add plugin/sim scenario: landed fail-soft turn fails; next turn restores anchor and retries chain from clean episode state.
- [x] 2.3 Add scenario for catalog-miss inline re-resolve writing status/report and not latching quota.
- [x] 2.4 Add scenario proving same-model provider variants re-rank freely after quota/availability refresh (no session stickiness).
- [x] 2.5 Add/adjust fuzz or unit tests for unified failover decision table kinds/latches/retry/terminal outcomes.
- [x] 2.6 Add sim scenario proving exhaustive eligible-chain traversal before fallback/terminal, with cap/degraded reporting behavior.

## 3. Implementation

- [x] 3.1 Extract pure failover decision table in shared/core and wire `plugin/src/v2.js` `http.request`, `http.response`, and `retry` to it.
- [x] 3.2 Implement anchor restore-on-success at prompt/context boundary with loop-break guards; preserve failure-driven restore.
- [x] 3.3 Ensure resolver/availability path allows same-model variant re-ranking on refresh and records selected variant in status.
- [x] 3.4 Ensure runtime failover exhausts eligible `chainAll` candidates before `fallbackModel`/terminal, with `tried` exclusion and cap/degraded reporting.
- [x] 3.5 Normalize status writes and deduped failover reports for all resolved pick changes.

## 4. Docs, build, validation

- [x] 4.1 Update `plugin/README.md`, `openchamber-modelselect/README.md`, and `AGENTS.md` notes affected by flow behavior.
- [x] 4.2 If `core/` changed, run `mise run build-core` and commit regenerated `github-action/src/shared/core/` and `plugin/src/shared/core/`.
- [x] 4.3 Run `node --check plugin/src/v2.js plugin/src/proxy.js`, relevant tests, `npm run sim`, and lint commands required by touched files.
- [x] 4.4 Run `openspec validate routing-flow-fluid-failover` and fix any issues.
