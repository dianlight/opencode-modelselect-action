# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets approved extensions send notifications. The modelselect status surface cannot report quota exhaustion or routing failures to the user without relying on host-generated rows.

## What Changes

- Send notifications from the extension when a wait resolves or a quota limit is hit, only after the user opts in.
- Respect the host approval state and skip notifications when not opted in.
- Keep notification payloads free of secrets and credentials.
- Add tests for opted-in, not-opted-in and host-without-capability paths.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-notifications`: an approved extension can send user-visible notifications.

### Modified Capabilities

- `quota-provider-configured-state`: quota exhaustion can notify the user through the extension.

## Impact

`openchamber-modelselect/service/src/`, manifest declarations, service tests.

## Out of Scope

- Changing quota computation.
- Sending notifications without opt-in.
- Notification UI.
