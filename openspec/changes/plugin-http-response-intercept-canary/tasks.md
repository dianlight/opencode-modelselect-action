# Tasks

## 1. Hook response contract

- [ ] 1.1 Register the `session.http.request` response branch behind the OpenCode `>=2.4.4` floor for bundled and external OpenCode servers, and verify a lower-version sim scenario leaves normal routing untouched.
- [ ] 1.2 Return `event.response` as the model answer without touching upstream transport, and verify tests assert no body or credential logging.
- [ ] 1.3 Hand back to normal proxy routing and failover when no response is set, and verify existing anchor and translation sim scenarios still pass.

## 2. Status and failover reporting

- [ ] 2.1 Record plugin-answered requests in session status as a resolved pick change and verify deduped reports.
- [ ] 2.2 Add the interception outcome to the shared failover decision table and verify tests cover answer, decline, and error cases.

## 3. Documentation and flow schema

- [ ] 3.1 Update `docs/routing-flow.md` with the current and target flow schemas for the hook-response branch, and verify the doc matches implementation.
- [ ] 3.2 Document the OpenCode `>=2.4.4` floor (bundled and external server) in `plugin/README.md` and `AGENTS.md`, and verify references to `docs/routing-flow.md`.
- [ ] 3.3 Add sim scenarios under `sim/scenarios/plugin/` for hook response, hook decline, and external-server interception, and verify `npm run sim` passes.

## 4. Validation

- [ ] 4.1 Run `node --check` on touched JS files and `npm run sim`, and verify all pass.
- [ ] 4.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Workflow follow-up

- Archive the change after implementation, review, and stable SDK floor availability.
