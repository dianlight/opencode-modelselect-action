# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets extensions complete waits without waking sessions. The modelselect waits currently wake the session even when the condition merely resolved, adding noise and extra model turns.

## What Changes

- Resolve a wait from the extension without waking the agent when the condition completes on its own.
- Keep wake behavior for waits that explicitly require an agent response.
- Guard the completion capability and fall back to the current wake path on hosts without it.
- Add a sim scenario asserting no wake occurs on extension-side completion.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-wait-completion`: an extension can complete a pending wait without waking the session.

### Modified Capabilities

- `modelselect-waits`: waits may finish without a wake when the extension confirms completion.

## Impact

`openchamber-modelselect/service/src/main.js`, wait declarations, service tests and sim scenarios.

## Out of Scope

- Changing when waits fire.
- Suppressing required wake delivery.
- Host wait UI.
