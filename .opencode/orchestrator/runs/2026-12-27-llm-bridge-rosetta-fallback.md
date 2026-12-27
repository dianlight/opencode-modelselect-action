# run: llm-bridge-rosetta-fallback   status: active
request: Add llm-bridge as fallback when Rosetta is unable to translate (auto-rosetta path) — acceptance: Rosetta primary; on Rosetta translation failure (request/response/stream) try llm-bridge; if both fail keep existing failover/explicit-error behavior; no silent drop; no change to non-rosetta anchors; unit tests + sim scenario(s) + docs updated; node --test plugin/test, node --check touched files, npm run sim green
base: main @ 99cba9c

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| llm-bridge-fallback | implementation | pending | normal | session-default | - | - | - | 0 | - |

## Decisions
- 2026-12-27: Scope A confirmed by user: fallback inside `auto-rosetta` (not the separate `auto-llm-bridge` virtual-model OpenSpec). Rosetta primary; llm-bridge only on Rosetta translation failure.
- 2026-12-27: Pin `llm-bridge@2.0.1` (CJS+ESM, no runtime deps, supports openai/anthropic/google/openai-responses + streaming). Fallback on any Rosetta translation throw; keep existing failover/terminal semantics when both fail.
- 2026-12-27: No orchestrator model pools configured; session-default model for all subagents.

## Findings & risks
- llm-bridge streaming/response SSE shape may differ from rosetta output; mitigate with adapter boundary + conformance tests + fail-closed when both fail.
- Plugin tests/sim need plugin/node_modules installed in worktree (learning 2026-12-21/24).
- Sim must run with env -u OPENCHAMBER_OPENCODE_CWD -u OPENCHAMBER_RUNTIME (learning 2026-12-25).
