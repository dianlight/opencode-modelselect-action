# Tasks

## 1. Gzip request bodies

- [x] 1.1 Verify gzip body handling on bundled and external OpenCode `>=2.4.3` servers. Decoding before inspection/rewriting is implemented and unit-tested (header-driven, no OpenCode-version gate); the sim harness covers both server modes (`plugin/proxy-gzip-forward` bundled, `plugin/proxy-gzip-forward-external` at appVersion 2.4.3).
- [x] 1.2 Preserve the request encoding contract when forwarding upstream, and verify tests assert no body is sent partially decoded or corrupted.
- [x] 1.3 Reject undecodable gzip bodies terminally (400 `modelselect_request_decode`, never forwarded, not a failover input), and verify the sim scenario `plugin/proxy-gzip-decode-failure` covers it. Terminal exhaustion does not apply: no candidate is tried.
- [x] 1.4 Add a sim scenario for an unsupported content encoding (`br`/`deflate`) expecting a terminal 400 `modelselect_request_encoding` with no upstream fetch (`plugin/proxy-unsupported-encoding`).

## 2. Prompt-cache integrity

- [x] 2.1 Preserve the leading developer message and cacheable prefix when re-resolving a failed candidate or restoring a landed fail-soft anchor, and verify tests cover GPT-6.2 Responses routes via Zen, Azure, Copilot, and OpenRouter.
- [x] 2.2 Gate cache-prefix handling on OpenCode `>=2.3.2` and verify non-GPT-6.2 routes are unchanged.

## 3. Documentation and flow schema

- [x] 3.1 Update `docs/routing-flow.md` with current and target flow schemas for gzip decoding and cache-prefix failover, and verify the doc matches implementation. The proxy transport half (gzip decode/re-encode, credential ownership, downstream abort, timeouts, buffered-body cap) plus the prompt-cache prefix capture/restore contract are documented.
- [x] 3.2 Document the gzip host floor (`>=2.4.3` sends gzip; proxy handling itself is header-driven with no version gate) and the cache gate (`>=2.3.2`) in `plugin/README.md` and `AGENTS.md`, and verify references to `docs/routing-flow.md`.
- [x] 3.3 Add sim scenarios under `sim/scenarios/plugin/` for gzip body handling, decode failure, and cache-prefix failover, and verify `npm run sim` passes. Decode-failure (existing), successful gzip forwarding (bundled + external), unsupported encoding (1.4), and cache-prefix failover scenarios cover it.

## 4. Validation

- [x] 4.1 Run `node --check` on touched JS files and `npm run sim`, and verify all pass.
- [x] 4.2 Run `mise run lint-yaml` after YAML/OpenSpec edits and verify clean output.

## Workflow follow-up

- Archive the change after implementation and review requirements are satisfied.
