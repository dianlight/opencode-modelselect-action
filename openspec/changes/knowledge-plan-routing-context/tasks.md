# Tasks

## 1. Knowledge hints

- [ ] 1.1 Read Project Knowledge plan and todo text through the canary SDK in `plugin/src/v2.js`, and verify the fixture exposes only derived task-type hints to the router.
- [ ] 1.2 Apply plan hints after explicit task configuration and the agent-task map, and verify the conflict fixture keeps the user mapping.
- [ ] 1.3 Record only derived task type and hint source, and verify no plan or todo text appears in status, caches or reports.

## 2. Flow and verification

- [ ] 2.1 Update `docs/routing-flow.md` with current and target evidence-marked task-type hint ownership, and verify both schemas appear in the diff when the boundary changes.
- [ ] 2.2 Add a sim scenario for plan hints, conflicting mapping and absent surface, and verify `npm run sim` passes.
- [ ] 2.3 Rebuild vendored core and plugin bundles, and verify `npm test`, `bun run check` and the bundle staleness check pass.
