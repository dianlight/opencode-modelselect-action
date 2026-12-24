# Proposal

## Why

OpenCode 2.6.4 extends the experimental transcription endpoint to support
audio-capable chat models, `chat-completions`-backed transcription models,
and optional images. The existing `adopt-experimental-transcription` change
can be finalized against the expanded stable contract.

## What Changes

- Finalize transcription endpoint adoption against the expanded contract.
- Support audio-capable chat models and chat-completions-backed transcription.
- Add optional image context for visual transcription.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `transcription-generation`: expanded stable contract.

## Impact

- `plugin/src/`, `core/`, tests.

## Out of Scope

- Changing transcription model scoring.
