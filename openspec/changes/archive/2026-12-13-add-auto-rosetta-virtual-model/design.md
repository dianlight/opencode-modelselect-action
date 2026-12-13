# Design

## Context

The plugin registers virtual `modelselect` models and routes requests through a local proxy (`plugin/src/v2.js`, `plugin/src/proxy.js`). Today the proxy is transport-only and protocol translation is avoided by protocol-aware routing/fail-soft. See `proposal.md` and `specs/rosetta-responses-proxy/spec.md`. This change adds a Responses-facing virtual model whose proxy performs protocol translation using Rosetta-ai.

## Goals / Non-Goals

**Goals:**

- Expose `modelselect/auto-rosetta` to OpenCode as OpenAI Responses (`@ai-sdk/openai`, `responses`).
- Translate OpenAI Responses requests/streams to the selected upstream protocol and back to OpenAI Responses.
- Reuse existing modelselect selection, quota, budget, media, availability, and failover rules.
- Keep legacy virtual models unchanged.

**Non-Goals:**

- Making every upstream feature lossless.
- Replacing existing virtual anchors.
- Changing OpenChamber UI or task scoring.

## Decisions

1. **OpenCode-facing protocol is OpenAI Responses.** Rationale: Responses is expressive for tools/reasoning/structured output and matches the requested "OpenAI/response". Alternative: Chat Completions, simpler but less expressive; rejected for this model per request.

2. **Translation happens only in proxy for `auto-rosetta`.** Rationale: OpenCode already shaped the request as Responses; proxy can translate before upstream dispatch and translate back before responding. Alternatives: OpenCode-side adapter changes impossible here; transport-only proxy insufficient.

3. **Use `@zenmux/rosetta-ai` pair converters.** Rationale: explicit request/response/stream converter API fits proxy gateway shape. Alternatives: llm-bridge (separate change), custom translator (high cost/risk).

4. **Upstream selection before translation target is fixed.** Resolve concrete model with existing rules, inspect its protocol, choose Rosetta converter pair `Responses <-> target`. If no supported pair, mark translation-unsupported and fail over.

5. **Streaming uses translator stream conversion, not byte passthrough.** For SSE/streaming responses, parse upstream stream events and emit Responses events. Buffering only where required for correctness; avoid buffering whole normal streams.

6. **Errors/usage are normalized explicitly.** Map upstream errors to Responses-compatible error envelopes; preserve status/code/message when possible. Record translation gaps in diagnostics/status without logging secrets/body content.

7. **Dependency is opt-in and pinned.** Add `@zenmux/rosetta-ai` to plugin dependencies with pinned version, audit bundle size/runtime compatibility (Node >=20, ESM/CJS). Alternative: vendor minimal converter code; rejected initially due maintenance cost, but may be fallback if dependency constraints block.

8. **No behavior change for legacy anchors.** Translation path is gated by virtual model id `auto-rosetta`; existing anchors keep current transport/protocol-fail-soft paths.

## Risks / Trade-offs

- **[Protocol fidelity loss]** → Conformance matrix by protocol/feature; explicit unsupported-translation failure/failover; no silent drop of required content/tool calls/errors.
- **[Streaming complexity]** → Dedicated stream translation tests/sims; preserve backpressure; timeouts/cancellation mapped.
- **[Dependency/bundle impact in zero-dep plugin]** → Pin version, measure install/size, verify CJS/Node20 runtime, document rollback.
- **[Provider-specific features unavailable]** → Expose diagnostics/status; document supported subset.
- **[Latency/cost overhead]** → Keep translation in-process, avoid unnecessary buffering, benchmark in implementation.

## Migration Plan

Additive virtual model registration. No config migration. Rollback by removing `auto-rosetta` registration and translation path; existing anchors unaffected. Update `docs/routing-flow.md` in same change because routing/protocol ownership flow changes.

## Resolved questions

- **Which `@zenmux/rosetta-ai` version, and bundled or installed?** Pinned
  `1.0.44` as a normal dependency in `plugin/package.json` (CJS `require`
  works; it is loaded lazily only when a translation is actually requested,
  so the plugin still starts on Node 20). Rosetta declares `engines.node >=22`,
  so auto-rosetta translation requires Node 22+; CI and the published plugin
  run on Node 26. The gap is documented in `plugin/README.md` together with
  the supported translation matrix. No bundling/vendoring was needed.
- **Failover-first or explicit-error-first?** Failover-first, following the
  existing policy: an unsupported endpoint is skipped when resolving a
  stateless candidate, a translation failure tries the next eligible
  candidate, and an exhausted chain returns an explicit `502` with
  `ROSETTA_UNSUPPORTED_FEATURE` / `ROSETTA_UNSUPPORTED_PROTOCOL`. Terminal
  upstream errors keep their status in a Responses-shaped error envelope.
  Session (stamped) paths fail explicitly rather than switching models.
