# Proposal

## Why

OpenChamber canary `2.8.3-canary.20261204.47` ships the new work-status capability
`[work-status] pass the open session to extension status sources` (pr=7779), which
graduated into OpenChamber stable `2.9.0` (released 2026-12-05). The host now passes
the open session to extension status sources authoritatively, instead of the
modelselect status sources inferring the relevant session context from their own
reads.

The modelselect Work Status sources (quota rows, wait rows, delivery hints) still
rely on inference and local latches, so they can drift from what the host considers
the open session while a session switch or a follow-up turn is in flight.

## What Changes

- Adopt the host-provided open-session context in the extension status sources.
- Use the authoritative open-session context for delivery state and wait answers
  instead of inferring from local state, keeping the existing fail-soft path for
  hosts below the floor.
- Keep the status section row budget and payload shape unchanged.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).
- Minimum OpenCode: `>=2.4.5` (host turn events feeding delivery state).

## Capabilities

### New Capabilities

- `status-source-open-session`: extension status sources read the host-provided
  open session context.

### Modified Capabilities

- `provider-model-selection`: the Work-Status delivery-state requirement now has a
  host-authoritative open-session source.

## Impact

- `openchamber-modelselect/service/src/` status sources.
- `plugin/src/` shared core when delivery hints surface there.
- Tests under `openchamber-modelselect/test/` and sim scenarios under
  `sim/scenarios/service/`.

## Out of Scope

- Changing the host status push transport.
- Changing the status section row budget or view schema.
- UI changes.
