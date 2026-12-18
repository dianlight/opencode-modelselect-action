# model-type-routing Specification

## Purpose

Routes specialized non-chat work (TTS, speech, embeddings, music, decision,
routing, tool-calling, image, video, transcription) to models whose type
matches, through dedicated `modelselect/auto-*` virtual anchors, while keeping
the model-type compatibility gate in the shared routing core.

## ADDED Requirements

### Requirement: Task types declare required model types

Every task type MUST declare a `model_types` list. Existing task types MUST
include `text` plus any secondary type they need (for example `ui-design`
requires `["text", "vision"]`). The ten specialized task types MUST declare
their single specialized type.

#### Scenario: Specialized task filters candidates

- **WHEN** the chain is built for task type `image`
- **THEN** only candidates whose normalized model types include `image` survive
- **AND** candidates without `image` are excluded as `model type mismatch`

### Requirement: Models carry normalized model types

Each model entry MUST carry a normalized `model_types` list. Missing or unknown
metadata MUST default to `["text"]`.

#### Scenario: Legacy model defaults to text

- **WHEN** a catalog row has no model-type metadata
- **THEN** it is treated as `["text"]`
- **AND** it serves text tasks but is excluded from specialized tasks

### Requirement: Model-type compatibility gate

`core/chain.js` `exclusionReason` MUST compare the wanted types against the
row's types and return `model type mismatch` when they share no element. The
gate MUST run in both the v2 registry chain and the v1 fallback chain.

#### Scenario: Mismatched candidate excluded

- **WHEN** a text-only model is a candidate for the `tts` task
- **THEN** it is excluded with reason `model type mismatch`

### Requirement: Specialized virtual anchors

The plugin MUST register ten virtual anchors: `modelselect/auto-tts`,
`modelselect/auto-speech`, `modelselect/auto-embedding`,
`modelselect/auto-music`, `modelselect/auto-decision`,
`modelselect/auto-router`, `modelselect/auto-tool-call`,
`modelselect/auto-image`, `modelselect/auto-video`,
`modelselect/auto-transcription`. Each MUST map to its matching task type.

#### Scenario: Anchor resolves to specialized task

- **WHEN** a session uses `modelselect/auto-image`
- **THEN** routing resolves the `image` task chain

### Requirement: Chat vs non-chat dispatch

Chat-typed anchors (`auto-router`, `auto-tool-call`, plus legacy anchors) MUST
dispatch through the proxy with an `@ai-sdk/*` package. Non-chat anchors
(`auto-tts`, `auto-speech`, `auto-embedding`, `auto-music`, `auto-image`,
`auto-video`, `auto-transcription`) MUST rely on proxy pass-through paths for
their native endpoints. `auto-decision` MUST dispatch natively to the
systemone base.

#### Scenario: Non-chat anchor uses pass-through

- **WHEN** a request targets an embedding endpoint through `auto-embedding`
- **THEN** the proxy forwards it without Responses/chat translation

### Requirement: No voice capabilities introduced

These anchors MUST NOT introduce voice input, speech recognition or microphone
capabilities. They are model-type metadata and routing only.

#### Scenario: Specialized anchor scope

- **WHEN** `auto-speech` is registered
- **THEN** it routes to speech models only and adds no microphone or
  recognition feature
