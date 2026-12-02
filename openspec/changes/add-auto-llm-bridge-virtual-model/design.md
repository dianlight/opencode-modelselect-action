# Design

## Context

The plugin registers virtual `modelselect` models and routes requests through a local proxy (`plugin/src/v2.js`, `plugin/src/proxy.js`). Today the proxy is transport-only and protocol translation is avoided by protocol-aware routing/fail-soft. See `proposal.md` and `specs/llm-bridge-responses-proxy/spec.md`. This change adds a Responses-facing virtual model whose proxy performs protocol translation using llm-bridge.

## Goals / Non-Goals

**Goals:**

- Expose `modelselect/auto-llm-bridge` to OpenCode as OpenAI Responses (`@ai-sdk/openai`, `responses`).
- Translate OpenAI Responses requests/streams to the selected upstream protocol and back to OpenAI Responses.
- Reuse existing modelselect selection, quota, budget, media, availability, and failover rules.
- Keep legacy virtual models unchanged.

**Non-Goals:**

- Making every upstream feature lossless.
- Replacing existing virtual anchors.
- Changing OpenChamber UI or task scoring.

## Decisions

1. **OpenCode-facing protocol is OpenAI Responses.** Rationale: Responses is expressive for tools/reasoning/structured output and matches the requested "OpenAI/response". Alternative: Chat Completions, simpler but less expressive; rejected for this model per request.

2. **Translation happens only in proxy for `auto-llm-bridge`.** Rationale: OpenCode already shaped the request as Responses; proxy can translate before upstream dispatch and translate back before responding. Alternatives: OpenCode-side adapter changes impossible here; transport-only proxy insufficient.

3. **Use `llm-bridge` as universal translator.** Rationale: universal format supports N-way routing and has OpenAI Responses, Chat, Anthropic Messages, Google formats plus streaming helpers. Alternatives: rosetta-ai (separate change), custom translator (high cost/risk).

4. **Normalize through universal format with explicit wire mapping.** Incoming Responses wire -> llm-bridge input format/universal; select upstream protocol; universal -> target wire; upstream response/stream -> universal/events -> Responses wire. Rationale: single internal representation. Alternative: direct pairwise converters; rejected for this change because llm-bridge's value is the universal hub.

5. **Streaming uses llm-bridge stream parse/emit where compatible.** For SSE/streaming responses, parse upstream provider stream into universal events and emit OpenAI Responses-compatible stream events. Buffer only when required for event integrity.

6. **Errors/usage are normalized explicitly.** Map upstream/provider errors through llm-bridge error translation where available, then to Responses-compatible error envelopes. Preserve status/code/message when possible; no silent dropping of terminal errors.

7. **Dependency is opt-in and pinned.** Add `llm-bridge` to plugin dependencies with pinned version, verify Node >=20/CJS or bundling strategy. Alternative: vendor/adapt code; rejected initially due maintenance cost.

8. **No behavior change for legacy anchors.** Translation path is gated by virtual model id `auto-llm-bridge`; existing anchors keep current transport/protocol-fail-soft paths.

## Risks / Trade-offs

- **[Universal-format fidelity loss]** → Conformance matrix by protocol/feature; explicit unsupported-translation failure/failover; no silent drop of required content/tool calls/errors.
- **[Streaming complexity]** → Dedicated stream translation tests/sims; preserve backpressure; cancellation/timeout handling.
- **[Dependency/bundle impact in zero-dep plugin]** → Pin version, measure install/size, verify runtime/bundle format, document rollback.
- **[Provider-specific features unavailable]** → Expose diagnostics/status; document supported subset.
- **[Latency/cost overhead]** → Keep translation in-process, avoid unnecessary buffering, benchmark in implementation.

## Migration Plan

Additive virtual model registration. No config migration. Rollback by removing `auto-llm-bridge` registration and translation path; existing anchors unaffected. Update `docs/routing-flow.md` in same change because routing/protocol ownership flow changes.

## Open Questions

- Which `llm-bridge` version supports the needed OpenAI Responses wire conversions with Node 20/CJS plugin runtime, and should it be bundled or installed as dependency?
- For unsupported llm-bridge conversion/feature, should default be failover-first or explicit-error-first when no other eligible candidate exists? (default should follow existing failover policy: fail over through eligible chain, explicit terminal error when exhausted.)
