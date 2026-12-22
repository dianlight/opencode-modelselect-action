# Tasks

## 1. Classification

- [ ] 1.1 Trace the candidate-failure path for terminal empty answers in `plugin/src/shared/core/free-quota.js` and terminal detection in `plugin/src/proxy.js`; record which branch fires today. Verify: a test reproducing an empty stop shows the current outcome.
- [ ] 1.2 Classify a terminal stop with empty content as completed, not failed, in the shared decision table: no latch, no exclusion, no chain advance. Verify: unit test asserts no failed-ref and no latch.
- [ ] 1.3 Keep malformed streams failing: terminal detection runs before the empty-stop rule. Verify: a stream without a terminal event still yields the truncation error.

## 2. Sim and docs

- [ ] 2.1 Add a sim scenario with a replayed empty-stop upstream and one with a truncated stream. Verify: `npm run sim` passes both.
- [ ] 2.2 Update `docs/routing-flow.md` with the empty-stop vs truncated distinction. Verify: the flow schema names both outcomes.
