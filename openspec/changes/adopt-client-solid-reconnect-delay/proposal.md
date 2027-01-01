# Proposal

## Why

OpenCode v2.5.1 adds a `reconnectDelay` option to `createClientConnection` in `@opencode/client/solid`. The OpenChamber modelselect extension/service uses the client connection for status and control flows; exposing or honoring reconnect delay avoids tight reconnect loops and makes disconnect behavior predictable.

## What Changes

- Pass/configure `reconnectDelay` where the extension/service creates OpenCode client connections.
- Pick a conservative default and allow environment/config override if already supported by the surrounding config pattern.
- Add tests for reconnect option wiring.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.12.1` (client surface aligned with OpenCode v2.5.1+).

## Capabilities

### New Capabilities

- `client-reconnect-delay`: client connections use explicit reconnect delay.

### Modified Capabilities

- `extension-service-client`: connection setup includes reconnect delay wiring.

## Impact

- `openchamber-modelselect/service/src/` (or client creation sites).
- Tests for option wiring.

## Out of Scope

- UI changes.
- Transport protocol changes.
