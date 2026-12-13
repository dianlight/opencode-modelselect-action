# Tasks

## 1. Gzip request bodies

- [ ] 1.1 Verify gzip body handling on bundled and external OpenCode `>=2.4.3` servers. Decoding before inspection/rewriting is implemented and unit-tested, but the proxy has no OpenCode-version gate and there is no separate bundled/external test, so this stays open until a host-level harness covers both server modes.
- [x] 1.2 Preserve the request encoding contract when forwarding upstream, and verify tests assert no body is sent partially decoded or corrupted.
- [ ] 1.3 Classify decode failures as explicit failover inputs, and verify sim scenarios cover decode failure and terminal exhaustion. Shipped behavior is a terminal 400 `modelselect_request_decode` (never forwarded) and the sim covers decode failure only, so this stays open unless the classification and an exhaustion scenario are implemented.

## 2. Prompt-cache integrity

- [ ] 2.1 Preserve the leading developer message and cacheable prefix when re-resolving a failed candidate or restoring a landed fail-soft anchor, and verify tests cover GPT-6.2 Responses routes via Zen, Azure, Copilot, and OpenRouter.
- [ ] 2.2 Gate cache-prefix handling on OpenCode `>=2.3.2` and verify non-GPT-6.2 routes are unchanged.

## 3. Documentation and flow schema

- [ ] 3.1 Update `docs/routing-flow.md` with current and target flow schemas for gzip decoding and cache-prefix failover, and verify the doc matches implementation. The proxy transport half (gzip decode/re-encode, credential ownership, downstream abort, timeouts, buffered-body cap) is documented; the cache-prefix failover schema belongs to the parallel v2 work.
- [ ] 3.2 Document both OpenCode floors in `plugin/README.md` and `AGENTS.md`, and verify references to `docs/routing-flow.md`.
- [ ] 3.3 Add sim scenarios under `sim/scenarios/plugin/` for gzip body handling, decode failure, and cache-prefix failover, and verify `npm run sim` passes.

## 4. Validation

- [ ] 4.1 Run `node --check` on touched JS files and `npm run sim`, and verify all pass.
- [ ] 4.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Workflow follow-up

- Archive the change after implementation and review requirements are satisfied.
