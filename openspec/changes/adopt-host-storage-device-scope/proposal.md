# Proposal

## Why

OpenChamber 2.10.0 exposes `host.storage` with `{ scope: 'device' }`, letting an
extension keep preferences per device instead of per project or globally. The
modelselect extension currently mixes device-local state (such as the last
selected machine or panel layout) into project or global storage, which leaks
across devices and machines.

## What Changes

- Use `host.storage` with `scope: 'device'` for device-local preferences in the
  service and panel, keeping project-scoped state where it belongs.
- Add a migration path from the previous storage location.
- Add tests for device vs project scoping.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.0`.
- Stable: `@openchamber/sdk` `>=2.10.0`.

## Capabilities

### New Capabilities

- `device-scoped-extension-storage`: extension preferences persist per device.

### Modified Capabilities

- `modelselect-settings`: device-local UI state no longer leaks across machines.

## Impact

- `openchamber-modelselect/service/src/`, `panel/src/`, service and panel tests.

## Out of Scope

- Changing routing or quota computation.
- Migrating secrets.
