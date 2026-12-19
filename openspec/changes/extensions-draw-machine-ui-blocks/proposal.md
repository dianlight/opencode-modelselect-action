# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets extensions draw a machine's UI blocks in its chats. Machine-session status currently falls back to plain text rows instead of the extension's richer blocks.

## What Changes

- Render machine-session UI blocks through the extension block surface when the host exposes it.
- Keep plain text fallback on hosts without the capability.
- Ensure machine-scoped data stays scoped to the owning machine.
- Add tests and a sim scenario for a machine chat with a UI block.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-machine-ui-blocks`: an extension can draw UI blocks in a machine's chats.

### Modified Capabilities

- `status-section-pending-requests`: machine-session rows may render as extension blocks.

## Impact

`openchamber-modelselect/service/src/` status/view builders, service tests and sim scenarios.

## Out of Scope

- Changing block contents on local sessions.
- Adding new status rows.
- Host block renderer.
