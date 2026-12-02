# Tasks

## 1. Dependency and runtime baseline

- [ ] 1.1 Evaluate `llm-bridge` versions for Node >=20 and plugin CJS/runtime compatibility, pin a chosen version in `plugin/package.json`, and verify `npm install`/`bun install` and `node --check` pass with the dependency present.
- [ ] 1.2 Add a translation adapter module boundary for llm-bridge request/response/stream conversion and verify unit tests cover Responses input mapping to universal format and target protocol mapping.
- [ ] 1.3 Document dependency/runtime decision and supported translation matrix in `plugin/README.md` and verify README states pinned version and known unsupported conversions/features.

## 2. Virtual model registration and routing

- [ ] 2.1 Register `modelselect/auto-llm-bridge` as OpenAI Responses (`api.package @ai-sdk/openai`, endpoint `responses`) without changing `auto-free-first`, `auto-go-first`, or `auto-small`, and verify plugin registration/sim tests show the new model and legacy anchors unchanged.
- [ ] 2.2 Route `auto-llm-bridge` through existing modelselect selection rules (task/tier/preference/availability/quota/budget/media/failover) and verify selected upstream candidates obey existing ordering and exclusion reasons.
- [ ] 2.3 Gate translation behavior to `auto-llm-bridge` only and verify legacy virtual models still use existing transport/fail-soft behavior with no regression in existing sim scenarios.

## 3. Proxy translation path

- [ ] 3.1 Implement request translation from OpenAI Responses wire through llm-bridge to selected upstream protocol, and verify unit tests cover text, tool calls, tool results, multimodal input, and unsupported-feature explicit failure.
- [ ] 3.2 Implement upstream response/stream translation back to OpenAI Responses through llm-bridge, and verify tests/sims cover streaming text, tool-call events, completion, usage, and error envelopes.
- [ ] 3.3 Map translation failures to existing failover/terminal behavior (fail over eligible chain; explicit terminal error when exhausted) and verify no required user content/tool call/terminal error is silently dropped.
- [ ] 3.4 Preserve proxy security/operational constraints (no body/token logging, timeout/cancellation handling, backpressure) and verify proxy tests assert no secret/body logging and correct stream termination.

## 4. Docs and flow schema

- [ ] 4.1 Update `docs/routing-flow.md` to document `modelselect/auto-llm-bridge`, OpenAI Responses OpenCode-facing protocol, proxy translation path, supported target protocols, and unchanged legacy anchors, and verify doc matches implementation.
- [ ] 4.2 Update `plugin/README.md` and `AGENTS.md` with auto-llm-bridge behavior, dependency, translation limits, and routing ownership notes, and verify docs reference `docs/routing-flow.md`.
- [ ] 4.3 Add/adjust sim scenarios under `sim/scenarios/plugin/` for auto-llm-bridge registration, request translation, streaming response translation, unsupported translation failover, and legacy anchor non-regression, and verify `npm run sim` passes.

## 5. Validation

- [ ] 5.1 Run targeted plugin/proxy tests, `node --check` on touched JS files, and `npm run sim`, and verify all pass.
- [ ] 5.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Workflow follow-up

- Archive the change after implementation and review requirements are satisfied.
- Verify the archived result and spec sync if needed.
