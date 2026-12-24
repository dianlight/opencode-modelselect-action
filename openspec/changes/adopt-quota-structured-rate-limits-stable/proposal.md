# Proposal

## Why

OpenCode 2.6.4 preserves Claude Code's structured usage-window rate-limit
details on `provider.quota` errors instead of dropping them into plain message
text. The existing `provider-quota-structured-details` change can be finalized.

## What Changes

- Finalize structured rate-limit detail adoption against the stable contract.
- Parse structured quota details from `provider.quota` errors.
- Update quota display surfaces to show structured window information.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `quota-structured-rate-limits`: stable provider.quota contract.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing quota calculation or display layout.
