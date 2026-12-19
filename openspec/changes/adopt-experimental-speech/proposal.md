# Proposal

## Why

OpenCode 2.6.0 adds `POST /api/experimental/generate/speech`. The modelselect
plugin routes specialized model types including speech and TTS, but does not
yet consume the speech generation surface.

## What Changes

- Consume the experimental speech endpoint through the plugin routing path for
  speech/TTS model types, including xAI and OpenCode speech providers.
- Keep speech generation behind the model-type compatibility gate.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `speech-generation-routing`: speech/TTS requests route through model selection.

## Impact

- `plugin/src/`, `core/`, tests.

## Out of Scope

- Adding voice input or microphone capabilities.
