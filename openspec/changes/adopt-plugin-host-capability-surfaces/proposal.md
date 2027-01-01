# Proposal

## Why

OpenCode v2.6.5 exposes richer plugin-host capabilities (`fetch`, `password`, `cors`, `workspace`, machine-link WebSocket upgrades, Durable Object WebSocket hibernation handlers, and a host `imageResizer` hook). The modelselect plugin/proxy currently relies on its own workarounds for some of these surfaces; adopting the host contracts removes duplicate plumbing and keeps behavior aligned with the host runtime.

## What Changes

- Audit plugin/proxy usage against the new host capabilities and adopt the supported ones.
- Replace local fetch/password/cors/workspace workarounds where the host now provides the contract.
- Gate any image-resizer or websocket-upgrade integration behind host capability detection.
- Add tests/sim coverage for the adopted surfaces.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.12.1` (ships OpenCode core with v2.6.5 host surfaces).

## Capabilities

### New Capabilities

- `plugin-host-capability-surfaces`: modelselect uses host-provided fetch/password/cors/workspace/image-resizer capabilities when present.

### Modified Capabilities

- `plugin-runtime`: plugin initialization and request handling prefer host-provided surfaces over local workarounds.

## Impact

- `plugin/src/`, `plugin/src/proxy.js`, shared core helpers.
- Tests/sim scenarios covering host capability presence/absence.

## Out of Scope

- UI-only host changes.
- Durable Object deployment changes outside the plugin host contract.
