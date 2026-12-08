# Proposal

## Why

OpenChamber canary `2.8.3-canary.20261204.47` ships the new model capability
`[models] load the model catalog from a backend without plugins` (pr=7799), which
graduated into OpenChamber stable `2.9.0` (released 2026-12-05). The host can now
load the model catalog natively, without a plugin in the loop.

The modelselect service and proxy currently maintain a fetched catalog
(`data/*.json` written by the maintenance run) and read from it for status rows,
cost estimates and routing decisions. A host-native catalog source removes the
dual-source drift risk and lets the extension adopt the authoritative host catalog.

## What Changes

- Adopt the host-provided model catalog in the service and proxy reads.
- Keep the maintenance-fetched catalog as a fallback for hosts below the floor.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).

## Capabilities

### New Capabilities

- `host-model-catalog-load`: the host loads the model catalog without plugins.

### Modified Capabilities

- `provider-model-selection`: task-to-model resolution reads the registry from the
  host-loaded catalog.
- `service-tier-cost-estimates`: cost estimates read from the host catalog.

## Impact

- `openchamber-modelselect/service/src/` catalog reads.
- `plugin/src/` shared core catalog usage.
- Tests under `plugin/test/` and `openchamber-modelselect/test/`.

## Out of Scope

- Changing the model scoring or ranking pipeline.
- Adding new catalog entries or price editing UI.
