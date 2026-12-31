# Proposal

## Why

OpenCode 2.6.0 exposes `experimental.generate.transcription` to plugins and
the transcription endpoint now supports audio-capable chat models, variants,
and optional images. The modelselect plugin already routes specialized model
types including transcription, but does not yet consume the transcription
generation surface.

## What Changes

- Consume `experimental.generate.transcription` where the plugin provides
  transcription routing, passing variant and optional image context.
- Validate audio and image inputs upfront and report content-filtered responses
  as errors without retrying, matching the endpoint contract.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `transcription-generation-routing`: transcription requests route through the
  plugin's model selection.

## Impact

- `plugin/src/`, `core/`, tests.

## Out of Scope

- Changing transcription model scoring.
