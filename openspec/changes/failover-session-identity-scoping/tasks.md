# Tasks

## 1. Identity scope

- [ ] 1.1 Read namespaced session and parent-session identity headers when present, and verify tests cover bundled and external OpenCode `>=1.18.34` servers.
- [ ] 1.2 Key quota latches and failover episodes by the resolved identity scope, and verify a subagent does not inherit its parent's paid-limit latch.
- [ ] 1.3 Fall back to current keying when headers are absent, and verify older-server sim scenarios are unchanged.

## 2. Status and reporting

- [ ] 2.1 Report the effective identity scope in session status and dedupe failover reports per scope, and verify no identity is persisted as a model pick.

## 3. Documentation and flow schema

- [ ] 3.1 Update `docs/routing-flow.md` with current and target flow schemas for identity-scoped latches and episodes, and verify the doc matches implementation.
- [ ] 3.2 Document the OpenCode `>=1.18.34` floor (bundled and external server) in `plugin/README.md` and `AGENTS.md`, and verify references to `docs/routing-flow.md`.
- [ ] 3.3 Add sim scenarios under `sim/scenarios/plugin/` for parent/subagent identity separation and header-absent fallback, and verify `npm run sim` passes.

## 4. Validation

- [ ] 4.1 Run `node --check` on touched JS files and `npm run sim`, and verify all pass.
- [ ] 4.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Workflow follow-up

- Archive the change after implementation and review requirements are satisfied.
