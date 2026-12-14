# Tasks

## 1. Host waiting reason ingestion

- [ ] 1.1 Forward host `waitingOn` values from `session.status` and `session.send` through the plugin session event stream, and verify the host fixture carries the reason unchanged.
- [ ] 1.2 Store and clear the host-derived waiting reason in `openchamber-modelselect/service/src/main.js`, and verify status and wait summary tests show the host reason over event guesses.
- [ ] 1.3 Keep latch and sync checks answered from request state plus live reads, and verify the existing stateless wait tests still pass.
- [ ] 1.4 Bump `@openchamber/sdk` to a `2.10.x` release and verify the exact `waitingOn` payload values for a starting vs running subagent against a 2.10 host (pinned `2.8.2` types have no `waitingOn` field); record the verified shapes in `docs/routing-flow.md` before consuming them.

## 2. Contract, flow and verification

- [ ] 2.1 Preserve the `contributes.waits` request and check contract with no new manifest capability, and verify an older-host fixture answers waits as before.
- [ ] 2.2 Update `docs/routing-flow.md` with current and target evidence-marked waiting-source ownership, and verify both schemas appear in the diff.
- [ ] 2.3 Add a sim scenario for host `waitingOn` and older-host fallback, and verify `npm run sim` passes.
- [ ] 2.4 Rebuild the extension bundle, and verify `bun run check`, `bun run test` and the bundle staleness check pass.
- [ ] 2.5 Add sim scenarios (from superseded `agent-process-lifecycle`): starting subagent reads pending not failed; idle-stopped subagent resolves the parent wait as finished. Verify `npm run sim` passes.
