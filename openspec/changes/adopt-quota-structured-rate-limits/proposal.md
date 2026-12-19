# Proposal

## Why

OpenCode 2.6.4 preserves Claude Code's structured usage-window rate-limit
details on `provider.quota` errors instead of dropping them into plain message
text. The modelselect quota surface parses quota errors as text, losing the
reset time and window details.

## What Changes

- Parse structured rate-limit details from `provider.quota` errors in the
  quota probe and status view.
- Surface reset time and window in the quota display and waits.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `quota-provider-configured-state`: structured rate-limit details preserved.

## Impact

- `openchamber-modelselect/service/src/`, tests.

## Out of Scope

- Changing quota polling cadence.
