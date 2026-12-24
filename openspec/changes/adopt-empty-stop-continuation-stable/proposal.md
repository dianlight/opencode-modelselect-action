# Proposal

## Why

OpenCode 2.6.5 continues model execution after an empty stop response instead
of prematurely ending the session. The existing `align-empty-stop-continuation`
change can be finalized now that the behavior is in core.

## What Changes

- Finalize empty-stop continuation alignment against the core contract.
- Remove any workaround that prematurely ended sessions on empty stops.
- Update routing flow to reflect the stable continuation behavior.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `empty-stop-continuation`: stable core behavior.

## Impact

- `plugin/src/`, tests, docs/routing-flow.md.

## Out of Scope

- Changing stop-response handling beyond continuation.
