# Tasks

## 1. Failover summary

- [ ] 1.1 Accumulate one episode-scoped exclusion summary in `core/failover.js` and vendored copies, and verify the unit test records refs, reasons, used ref and not-tried count.
- [ ] 1.2 Dedupe repeated canonical refs and merge reasons in stable order, and verify the mixed-reason fixture produces one `paid-limit + unavailable` entry.
- [ ] 1.3 Write the summary into session status from the plugin without changing the decision table, and verify the status test passes.

## 2. Views, flow and verification

- [ ] 2.1 Format the summary into the session action and existing status tooltip in `openchamber-modelselect/service/src/view.js`, and verify no row is added and the SDK row cap still holds.
- [ ] 2.2 Update `docs/routing-flow.md` with current and target evidence-marked report steps, and verify both schemas appear in the diff.
- [ ] 2.3 Add a sim scenario for mixed exclusions and a clean pick, and verify `npm run sim` passes.
- [ ] 2.4 Regenerate vendored core and plugin bundles, and verify `npm test`, `bun run check` and the staleness checks pass.
