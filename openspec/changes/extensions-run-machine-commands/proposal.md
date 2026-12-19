# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets extensions run machine commands and actions in their chats. Modelselect routing currently cannot invoke project actions on a paired machine from the extension.

## What Changes

- Route project actions from the extension to a paired machine through the machine-capable command surface.
- Guard the capability and keep local-only behavior on older hosts.
- Keep command allow/deny policy and permission prompts intact.
- Add tests for machine-targeted execution, denied action and old-host fallback.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-machine-commands`: an extension can run machine commands and actions in its chats.

### Modified Capabilities

- `plugin-routing-automations`: routing actions may target a paired machine.

## Impact

`openchamber-modelselect/service/src/`, command dispatch, service tests and sim scenarios.

## Out of Scope

- Changing permission policy.
- Executing on machines the user has not paired.
- Host UI.
