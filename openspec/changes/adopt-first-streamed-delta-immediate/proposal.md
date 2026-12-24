# Proposal

## Why

OpenCode 2.6.5 publishes the first streamed model delta immediately instead
of waiting for another event. The modelselect extension tracks throughput
and first-token timing in status and work-status surfaces. With deltas
arriving sooner, first-token metrics become more accurate and status updates
can be more responsive.

## What Changes

- Update throughput/first-token tracking to account for immediate first delta.
- Remove any buffering or delay workarounds in status update paths.
- Verify status-section row budget still holds with more frequent updates.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `status-throughput`: immediate first-delta awareness.

## Impact

- `openchamber-modelselect/`, `plugin/src/`, tests.

## Out of Scope

- Changing throughput calculation formulas.
