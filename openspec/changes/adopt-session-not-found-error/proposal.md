# Proposal

## Why

OpenCode 2.6.0 translates `Session.NotFoundError` to the public error matching
`isSessionNotFoundError` for Promise plugins. The modelselect plugin and proxy
currently treat missing sessions as generic errors, which surfaces misleading
failures and retries.

## What Changes

- Detect `isSessionNotFoundError` in the plugin and proxy and handle missing
  sessions gracefully (no retry, clear status).
- Update status view wording for missing sessions.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `modelselect-status-view`: missing sessions reported clearly.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, tests.

## Out of Scope

- Creating sessions automatically.
