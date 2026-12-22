# Proposal

## Why

`custom` is currently an endpoint **label** (which Console partner route to hit),
not a wire protocol. It conflates "route through the Console partner
(`/inference/custom/<conn_id>`)" with "no translation / opaque passthrough."
As a result, a chat-capable model on a custom route (e.g.
`openrouter/z-ai/glm-5.3:free`) is excluded from Rosetta because
`canTranslateTarget('custom')` returns `false`, even though it speaks
chat completions and could be translated. Conversely, a decision-only model on
a custom route (e.g. `openrouter/antdigital/lingdt-decision-fast-1.0:free`,
which requires `/api/v1/decisions`) is treated as routable `custom` with no
translation, so it slips through selection and reaches the wrong upstream
endpoint, producing a blocking 400.

The root cause is that endpoint/route and wire protocol are a single field.
Separating them lets Rosetta know "this custom endpoint speaks chat completions"
and translate accordingly, instead of treating all custom endpoints as opaque
passthrough — while still excluding endpoints whose protocol genuinely cannot
be served.

## What Changes

- Add a `protocol` field to `data/model-config.json` alongside `endpoints` and
  `endpoint_paths`: each model ref maps to its wire protocol
  (`chat`, `messages`, `responses`, `google`, `systemone`, or `decisions`).
  `custom` remains the **route label** (where to send); `protocol` carries the
  wire contract (how to serialize).
- Update `scripts/opencode_maintenance.py` to emit `protocol` per model, derived
  from the provider's `recommended_api` / `aisdk` metadata, with `systemone` for
  decision models and `chat` as the default for partners whose metadata is
  OpenAI-compatible.
- Update `plugin/src/shared/select.js`:
  - `endpointFor(config, model)` continues to return the route label.
  - Add `protocolFor(config, model)` returning the wire protocol, falling back
    to a derived protocol from the endpoint label (`custom` with unknown
    protocol → `null`, not `'chat'`).
  - Rosetta eligibility uses `protocolFor(...) ?? endpoint` instead of
    `endpointFor(...) ?? 'chat'`, so a `custom` model that speaks `chat` is
    translatable, and one whose protocol is `decisions`/`systemone` is excluded
    with a reported reason (`unsupported protocol decisions`).
- Update `plugin/src/shared/rosetta-translate.js`: `canTranslateTarget` and
  `normalizeTargetProtocol` accept the new `decisions` protocol; `decisions`
  is treated as non-translatable (passthrough only, if a passthrough path
  exists) — never silently coerced to `chat`.
- Update `plugin/src/proxy.js`: `isPassthroughPath` recognizes `/inference/custom`
  (Console partner route) so custom-endpoint requests are forwarded without
  Responses/chat translation; `targetUpstreamPath` handles `decisions` (forward
  to the upstream decisions endpoint unchanged).
- Update `plugin/src/v2.js`: `applyVirtualApi` uses the protocol (not the
  endpoint label) to choose the dispatch package/base; `endpointRoutable` in
  `select.js` keeps `custom` routable (route label) but consults `protocol`
  for chat-capability.
- Update `core/chain.js` `exclusionReason` and `core/registry.js` pool to
  carry `protocol` alongside `model_types` so the model-type/protocol gate is
  applied consistently in both v1 and v2 chains.
- Update `docs/routing-flow.md`, `plugin/README.md`, and OpenSpec rules.

## Out of Scope

- Implementing a native OpenCode decisions SDK dispatch (OpenRouter decisions
  remain a passthrough route; `auto-decision` anchor stays pinned to
  SystemOne unless a separate change adds decisions-native dispatch).
- Changing model scoring or pricing.
- Voice input, speech recognition or microphone capabilities.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.11.0`.
- Stable: OpenChamber `>=2.11.0`.

## Capabilities

### New Capabilities

- `endpoint-protocol`: endpoint (route) and wire protocol are separate metadata
  fields; Rosetta eligibility, passthrough detection, and dispatch package
  selection consult the protocol, not just the route label.

### Modified Capabilities

- `provider-model-selection`: model entries gain a `protocol` field alongside
  `endpoint`/`endpoint_paths`; selection gates on protocol compatibility.
- `proxy-request-gzip-handling` is unaffected (encoding is orthogonal).

## Impact

- `data/model-config.json`, `scripts/opencode_maintenance.py`,
  `core/chain.js`, `core/registry.js`, `core/catalog.js`,
  `plugin/src/shared/select.js`, `plugin/src/shared/rosetta-translate.js`,
  `plugin/src/proxy.js`, `plugin/src/v2.js`, `docs/routing-flow.md`,
  `plugin/README.md`, `AGENTS.md`, `openchamber-modelselect/README.md`.
