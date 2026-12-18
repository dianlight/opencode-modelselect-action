# Design

## Context

The plugin registers virtual `modelselect` models and routes requests through a
local proxy (`plugin/src/v2.js`, `plugin/src/proxy.js`). Task types are defined
in `config/task-types.yaml` and consumed by the maintenance run, which writes
`data/model-config.json` and `data/model-registry-v2.json`. The shared routing
core (`core/`) is vendored into the action and plugin.

## Goals / Non-Goals

**Goals:**

- Make every task type declare the model types it needs (`model_types`).
- Make every model carry a normalized `model_types` list.
- Gate the routing chain on model-type compatibility (`model type mismatch`).
- Expose ten specialized `modelselect/auto-*` virtual anchors that map to the
  new task types.
- Keep chat-typed anchors on the proxy/native-SDK dispatch path and non-chat
  anchors on proxy pass-through / native endpoints.
- Keep legacy anchors unchanged.

**Non-Goals:**

- Changing model scoring.
- Adding providers.
- Voice input, speech recognition or microphone capabilities.
- Full feature parity for every specialized endpoint.

## Decisions

1. **Model types are a normalized list, defaulting to `text`.** Legacy catalogs
   without type metadata keep behaving as text models (`core/catalog.js`
   `normalizeModelTypes`).

2. **Task types declare `model_types`.** Existing task types keep `text` plus
   their secondary type (e.g. `ui-design` → `["text", "vision"]`); new task
   types declare a single specialized type.

3. **The chain gate runs in `core/chain.js`.** `exclusionReason` compares the
   wanted types against the row's types after media/context/budget gates, so a
   model-type mismatch is reported as the specific exclusion reason.

4. **Virtual anchors map 1:1 to task types.** `taskTypeForVirtualId` maps each
   `auto-*` id to its task type; the proxy and hooks resolve through the same
   chain as any virtual anchor.

5. **Chat vs non-chat dispatch.** `virtualModelEntry(id, name, type)` carries a
   `type` field. In `applyVirtualApi`, non-chat anchors delete the `api` entry
   (provider default protocol) and, for `auto-decision`, pin `settings.baseURL`
   to the systemone base. Chat-typed anchors keep an `@ai-sdk/*` package and
   dispatch through the proxy.

6. **Proxy pass-through.** `isPassthroughPath` keeps the proxy from applying
   Responses/chat translation to native specialized endpoints (`/embeddings`,
   `/audio/speech`, `/audio/transcriptions`, `/images/`, `/videos/`,
   `/systemone`); streaming terminal injection is skipped on those paths.

7. **Multipart model rewrite.** For multipart/form-data stateless requests the
   proxy rewrites the `model` field in place so the selected model reaches the
   native endpoint.

## Risks / Trade-offs

- **[Native endpoint fidelity]** → pass-through relies on upstream native
  shapes; unsupported conversions are explicit errors, not silent drops.
- **[Model type metadata gaps]** → unknown types default to `text`, so a
  model without metadata still serves text tasks but is excluded from
  specialized ones until maintenance runs.
- **[Dispatch mismatch]** → chat-typed vs non-chat distinction must stay in
  sync with `isPassthroughPath`; documented here and in `docs/routing-flow.md`.

## Migration Plan

Additive: new task types, new anchors, new gate. Existing anchors and chains
keep their behavior; legacy catalogs default to `text`. No config migration
required beyond running maintenance.

## Open Questions

- Whether additional specialized endpoints need native SDK packages beyond the
  proxy pass-through paths.
