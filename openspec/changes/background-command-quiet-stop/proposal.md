# Proposal

## Why

OpenCode canary `2.11.1-canary.20261219.64` notes "update to 2.6.4 and stop background commands quietly". When `opencode run` or a session ends, lingering background shell, image, video, and transcription jobs can remain active, leaving stranded processes that consume resources and confuse the session state.

## What Changes

- Stop background shell commands, image generation jobs, video generation jobs, and transcription jobs quietly when the hosting session terminates, without emitting errors or leaving indicators in the composer.
- Ensure the service retains no wait state of its own; a restart between checks loses nothing.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1-canary.20261219.64`.
- Stable: `@openchamber/sdk` `>=2.11.1`.

## Capabilities

### New Capabilities

- `session.termination`: service clears all background jobs and latches on session end.

### Modified Capabilities

- `modelselect-waits`: wait guidance no longer asks agents to re-arm waits that already wake them (aligned with canary behavior).

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, sim scenarios.

## Out of Scope

- Changing when waits fire.
- Changing wake delivery.
- Host wait UI.
