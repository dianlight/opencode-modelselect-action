# Tasks

## 1. Dependency and runtime baseline

- [x] 1.1 Evaluate `@zenmux/rosetta-ai` versions for Node >=20 and plugin CJS/runtime compatibility, pin a chosen version in `plugin/package.json`, and verify `npm install`/`bun install` and `node --check` pass with the dependency present.
- [x] 1.2 Add a small translation adapter module boundary for Rosetta converters and verify unit tests cover converter selection for Responses -> chat/messages/google/responses targets.
- [x] 1.3 Document dependency/runtime decision and supported translation matrix in `plugin/README.md` and verify README states pinned version and known unsupported pairs/features.

## 2. Virtual model registration and routing

- [x] 2.1 Register `modelselect/auto-rosetta` as OpenAI Responses (`api.package @ai-sdk/openai`, endpoint `responses`) without changing `auto-free-first`, `auto-go-first`, or `auto-small`, and verify plugin registration/sim tests show the new model and legacy anchors unchanged.
- [x] 2.2 Route `auto-rosetta` through existing modelselect selection rules (task/tier/preference/availability/quota/budget/media/failover) and verify selected upstream candidates obey existing ordering and exclusion reasons.
- [x] 2.3 Gate translation behavior to `auto-rosetta` only and verify legacy virtual models still use existing transport/fail-soft behavior with no regression in existing sim scenarios.

## 3. Proxy translation path

- [x] 3.1 Implement request translation from OpenAI Responses wire to selected upstream protocol using Rosetta, and verify unit tests cover text, tool calls, tool results, multimodal input, and unsupported-feature explicit failure.
- [x] 3.2 Implement upstream response/stream translation back to OpenAI Responses, and verify tests/sims cover streaming text, tool-call deltas/events, completion, usage, and error envelopes.
- [x] 3.3 Map translation failures to existing failover/terminal behavior (fail over eligible chain; explicit terminal error when exhausted) and verify no required user content/tool call/terminal error is silently dropped.
- [x] 3.4 Preserve proxy security/operational constraints (no body/token logging, timeout/cancellation handling, backpressure) and verify proxy tests assert no secret/body logging and correct stream termination.

## 4. Docs and flow schema

- [x] 4.1 Update `docs/routing-flow.md` to document `modelselect/auto-rosetta`, OpenAI Responses OpenCode-facing protocol, proxy translation path, supported target protocols, and unchanged legacy anchors, and verify doc matches implementation.
- [x] 4.2 Update `plugin/README.md` and `AGENTS.md` with auto-rosetta behavior, dependency, translation limits, and routing ownership notes, and verify docs reference `docs/routing-flow.md`.
- [x] 4.3 Add/adjust sim scenarios under `sim/scenarios/plugin/` for auto-rosetta registration, request translation, streaming response translation, unsupported translation failover, and legacy anchor non-regression, and verify `npm run sim` passes.

## 5. Validation

- [x] 5.1 Run targeted plugin/proxy tests, `node --check` on touched JS files, and `npm run sim`, and verify all pass.
- [x] 5.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Validation results

- `npm test --prefix plugin`: 337/337 pass (includes 20 rosetta adapter and 8 rosetta proxy tests).
- `node --check` on every touched JS file (src, tests, sim adapters/engine/scenarios): clean.
- `mise run lint-yaml`: exit 0 (only pre-existing line-length warnings).
- `npm run sim`: 83/83 pass. All 6 new auto-rosetta scenarios pass, and the 3
  previously stale scenarios were refreshed in this change:
  `failover-reports-excluded-models` now asserts the full-chain report
  (`(rate-limited); using opencode-go/paid-a`, runtime-inventory gating from
  `f6b8c78`); `failsoft-restore-on-failure` now asserts the failed landed
  turn keeps the concrete model for failure-driven restore (`781a9ba`);
  `fallback-after-full-chain-exhaustion` now drives fallback through the
  armed-failover path (rate-limit instead of catalog-miss, which never
  consulted `fallbackModel`) and asserts
  `(rate-limited); using opencode/fallback-model`.

## Workflow follow-up

- Archive the change after implementation and review requirements are satisfied.
- Verify the archived result and spec sync if needed.
