# Proposal

## Why

OpenCode sessions and stateless calls need specialized non-chat model types
(TTS, speech, embeddings, music, decision, routing, tool-calling, image, video,
transcription), but the modelselect routing chain previously treated every
candidate as a generic text model. A chat model could be selected for a TTS
request, and a TTS model could be selected for a coding request, because
neither the task types nor the chain gate carried model-type compatibility.
There was also no virtual anchor a user could pick in the OpenCode model
picker for these specialized types, so the panel/command palette could not
route to them.

## What Changes

- Add `model_types` metadata to every task type in `config/task-types.yaml`
  (existing task types gain `["text", ...]` and ten new task types are added:
  `tts`, `speech`, `embedding`, `music`, `decision`, `router`, `tool-call`,
  `image`, `video`, `transcription`).
- Derive a normalized `model_types` list per model in the maintenance run and
  store it in `data/model-registry-v2.json` (and the flattened catalog rows).
- Add a model-type compatibility gate to `core/chain.js` `exclusionReason`:
  a candidate whose normalized model types share no element with the wanted
  types is excluded as `model type mismatch`.
- Register ten new virtual anchors in the plugin (`modelselect/auto-tts`,
  `modelselect/auto-speech`, `modelselect/auto-embedding`,
  `modelselect/auto-music`, `modelselect/auto-decision`,
  `modelselect/auto-router`, `modelselect/auto-tool-call`,
  `modelselect/auto-image`, `modelselect/auto-video`,
  `modelselect/auto-transcription`), each mapped to its task type.
- Distinguish chat-typed anchors (native SDK dispatch through the proxy) from
  non-chat anchors (proxy pass-through for native endpoints: embeddings,
  audio/speech, audio/transcriptions, images, videos; decision via the
  systemone base).
- Update task-type inference (`plugin/src/shared/detect.js`) and Jev fallback
  criteria (`plugin/src/shared/jev.js`) for the new task types.
- Update `docs/routing-flow.md`, plugin/extension READMEs and OpenSpec rules.

## Out of Scope

- Changing model scoring logic.
- Adding new providers.
- Voice input, speech recognition or microphone capabilities.
- Full feature parity for every specialized endpoint.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2`.
- Stable: OpenChamber `>=2.8.2`.

## Capabilities

### New Capabilities

- `model-type-routing`: task types declare required model types and the routing
  chain excludes candidates whose model type does not match; specialized
  virtual anchors expose this routing in the OpenCode model picker.

### Modified Capabilities

- `provider-model-selection`: model entries gain a normalized `model_types`
  list and task entries gain a `model_types` gate.

## Impact

- `config/task-types.yaml`, `config/model-capabilities.yaml`,
  `scripts/opencode_maintenance.py`, `core/catalog.js`, `core/chain.js`,
  `core/registry.js`, `plugin/src/v2.js`, `plugin/src/proxy.js`,
  `plugin/src/shared/detect.js`, `plugin/src/shared/jev.js`,
  `docs/routing-flow.md`, `plugin/README.md`,
  `openchamber-modelselect/README.md`, `AGENTS.md`, `SCOPE.md`.
