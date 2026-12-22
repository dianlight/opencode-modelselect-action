# Design

## Context

`custom` is currently an endpoint label (which Console partner route to hit), not
a wire protocol. It conflates "route through the Console partner
(`/inference/custom/<conn_id>`)" with "no translation / opaque passthrough."
The Rosetta filter (`canTranslateTarget`) only accepts `chat/messages/google/
responses`, so custom-endpoint models are excluded from Rosetta paths even when
they speak a translatable protocol.

## Goals / Non-Goals

**Goals:**
- Separate endpoint (route) from protocol (wire contract) in the routing metadata.
- Let Rosetta eligibility consult the protocol, not the route label.
- Let the proxy forward custom-endpoint requests without translation (passthrough)
  while still knowing whether the upstream speaks a translatable protocol.
- Keep `auto-decision` pinned to SystemOne (unchanged dispatch).

**Non-Goals:**
- Native OpenCode decisions SDK dispatch (OpenRouter decisions remain passthrough).
- Changing model scoring or pricing.
- Voice input / speech recognition / microphone capabilities.

## Decisions

1. **Config schema:** Add `protocol` top-level key to `data/model-config.json`,
   parallel to `endpoints` and `endpoint_paths`. Each model ref maps to one of:
   `chat`, `messages`, `responses`, `google`, `systemone`, `decisions`. Default
   (missing) = `null` (unknown), never coerced to `chat`.

2. **Resolution order:** `protocolFor(config, model)` checks provider-scoped key
   first, then bare id, then canonical-id normalized basename match (same
   logic as `endpointFor`). Falls back to `null` if no match.

3. **Rosetta eligibility:** `canTranslateTarget` consulted with the protocol.
   If protocol is `null` (unknown), the candidate is excluded from Rosetta
   paths with reason `unsupported protocol (unknown)`. If protocol is `custom`'s
   actual protocol (e.g. `chat`), it becomes translatable.

4. **Proxy passthrough:** `isPassthroughPath` recognizes `/inference/custom`
   so custom-endpoint requests are forwarded without Responses/chat translation.
   `targetUpstreamPath` handles `decisions` by forwarding to the upstream
   decisions endpoint unchanged.

5. **Selection gate:** `core/chain.js` `exclusionReason` and `core/registry.js`
   pool carry `protocol` alongside `model_types`. A candidate whose protocol
   is incompatible with the dispatch path (e.g. `decisions` on a chat path) is
   excluded with reason `protocol incompatible (<protocol>)`.

## Risks / Trade-offs

- Adding a field to the config increases maintenance complexity. Mitigated by
  deriving it automatically in `opencode_maintenance.py`.
- Unknown protocol for legacy/cached configs: fail closed (exclude from Rosetta)
  rather than defaulting to chat, which was the bug.
- Passthrough for custom endpoints assumes the upstream request/response shape
  matches what the host sends; if a custom endpoint speaks a different schema,
  this will surface as a runtime error (not a silent translation).

## Migration Plan

1. Add `protocol` to maintenance script output.
2. Update `endpointFor`/`protocolFor` in `select.js`.
3. Update Rosetta filter and proxy passthrough.
4. Rebuild vendored core, update tests/sim, regenerate config via maintenance.
5. Update docs.

## Open Questions

- Should `decisions` be a passthrough path in the proxy, or should it go through
  a dedicated decisions translation layer? (Recommendation: passthrough for now,
  matching `/systemone`.)
- Should `custom` models with `protocol: chat` be admitted to Rosetta translation?
  (Recommendation: yes, if the protocol is explicitly `chat`.)
