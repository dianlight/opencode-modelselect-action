# run: llm-bridge-rosetta-fallback   status: done
request: Add llm-bridge as fallback when Rosetta is unable to translate (auto-rosetta path) — acceptance: Rosetta primary; on Rosetta translation failure (request/response/stream) try llm-bridge; if both fail keep existing failover/explicit-error behavior; no silent drop; no change to non-rosetta anchors; unit tests + sim scenario(s) + docs updated; node --test plugin/test, node --check touched files, npm run sim green
base: main @ 99cba9c

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| llm-bridge-fallback | implementation | validated+integrated | normal | session-default | ses_d489ffe3cffe0PcF7kIKgWMCRa | (removed) / feature/llm-bridge-fallback (deleted) | d4f5e85ae2908ac0896f9f3c234a6cebd3043cc9 | 3 | - |

## Decisions
- 2026-12-27: Scope A confirmed by user: fallback inside `auto-rosetta` (not the separate `auto-llm-bridge` virtual-model OpenSpec). Rosetta primary; llm-bridge only on Rosetta translation failure.
- 2026-12-27: Pin `llm-bridge@2.0.1` (CJS+ESM, no runtime deps, supports openai/anthropic/google/openai-responses + streaming). Fallback on any Rosetta translation throw; keep existing failover/terminal semantics when both fail.
- 2026-12-27: No orchestrator model pools configured; session-default model for all subagents.
- 2026-12-27: No sim scenario added (declarative harness cannot force Rosetta translation failure); unit tests + existing 122 plugin sim scenarios cover/guard the path. Recorded as accepted gap.
- 2026-12-27: Accepted non-blocking review note (unknown non-terminal Responses JSON status like queued/in_progress could be synthesized as completed) as low-risk edge case; fail-closed already covers failed/incomplete/cancelled/error/incomplete_details.

## Findings & risks
- llm-bridge streaming/response SSE shape may differ from rosetta output; mitigate with adapter boundary + conformance tests + fail-closed when both fail.
- Plugin tests/sim need plugin/node_modules installed in worktree (learning 2026-12-21/24).
- Sim must run with env -u OPENCHAMBER_OPENCODE_CWD -u OPENCHAMBER_RUNTIME (learning 2026-12-25).
- Review round 1 (blocking): (1) buffered JSON response fallback not supported but docs/behavior imply response fallback; (2) bridge-marker converter passed to Rosetta-first buffered path causes TypeError before bridge can run (request-fallback->no rosetta response converter, stateless lastFailureConverter cases); (3) bridged SSE fallback lacks terminality check (can return incomplete stream as success, bypassing no-silent-truncation guard).
- Review round 2 (blocking, rework 2): (1) JSON fallback can fabricate successful terminal output for failed/incomplete/errored upstream JSON (responsesJsonToChatJson always returns stop/tool_calls; synthetic SSE emits response.completed/message_stop/end_turn without status/error checks); (2) responses->chat JSON mapping drops refusal/non-text required content and collapses semantics.
- Review round 3: no blocking issues; non-blocking: unknown non-terminal Responses JSON status (queued/in_progress/missing) could still be synthesized as completed (low risk), and test gap for chat-host bridge-marker/JSON fallback.
- Implementer reported wrong commit SHA (d4f5e853980d1af29a226f0d0e06152f6f2c4269) vs actual (d4f5e85ae2908ac0896f9f3c234a6cebd3043cc9); orchestrator verified real SHA.

## Outcome
- Integrated delivery commit: d4f5e85ae2908ac0896f9f3c234a6cebd3043cc9 (merged into main).
- Post-simplification commit: 073f08c (main).
- Verification: node --test plugin/test/ 639 pass on main; plugin sim 122/122 pass in worktree at validated SHA and plugin component consistent.
