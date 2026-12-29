# Proposal

## Why

The OpenChamber SDK adds `contributes.sessionEvents` for subscribing to session events from every project and `contributes.notifications` for becoming a notifications channel next to the phone. Modelselect's status surface cannot report quota exhaustion or routing failures without relying on host-generated rows.

## What Changes

- Declare the `sessionEvents` and `notifications` contributions in the extension manifest.
- Subscribe across projects and dedupe events per session.
- Respect the host's opt-in and approval state before sending a notification.
- Keep notification payloads free of secrets and credentials.
- Add tests for opted-in, not-opted-in and host-without-capability paths.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.11.2`.

## Capabilities

### New Capabilities

- `session-event-notifications`: an approved extension subscribes to cross-project session events and sends user-visible notifications.

### Modified Capabilities

- `quota-provider-configured-state`: quota exhaustion can notify through the extension.

## Impact

- `openchamber-modelselect/service/` manifest and event handling.
- Service tests for subscription and notification gating.

## Out of Scope

- Notification UI.
- Changing quota computation.
- Sending notifications without opt-in.
