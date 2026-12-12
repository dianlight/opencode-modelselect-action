# Tasks

## 1. Capability-gated hint path

- [ ] 1.1 Add a capability probe/config flag for the decision-classifier hint (default off/fail-soft), and verify a unit test shows no classifier call when capability or flag is absent.
- [ ] 1.2 Implement a bounded classifier request/response parser that accepts only known task-type ids, and verify tests reject malformed, unknown, and timed-out results.

## 2. Routing integration

- [ ] 2.1 Invoke the classifier only when explicit task selection and confident local detection are absent, and verify tests prove explicit `taskType`/agent-task-map/user selection wins.
- [ ] 2.2 Record the hint source (`decision-classifier` vs local/fallback) in status/debug output without storing prompt/response bodies, and verify a status test covers both paths.

## 3. Docs, sim, and checks

- [ ] 3.1 Update `docs/routing-flow.md` with current and target evidence-marked decision-hint branches, and verify both schemas appear in the diff.
- [ ] 3.2 Add sim scenarios for classifier available+valid, unavailable, invalid label, and timeout fallback, and verify `npm run sim` passes.
- [ ] 3.3 Run relevant lint/tests (`mise run lint-python` if Python touched, plugin/extension checks as applicable); verify they pass.
