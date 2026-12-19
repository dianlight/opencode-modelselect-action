# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` adds machine-chat extension
surfaces: machine commands and actions, extension links, tool cards and logos
in machine chats, panel toasts and link/copy/update calls, and extension UI
blocks. Modelselect ships a session action, a host-rendered status section and
a service-owned pick view. An untested machine path can leave the model-pick
action unreachable or show a pick from the wrong machine.

## What Changes

- Audit which of the new machine surfaces apply to modelselect's session
  action and status/pick views, and record the result as a capability decision.
- Define the expected pick source for a machine-targeted chat and assert that
  a pick is never read from the local machine's files when a machine session is
  open.
- Add contract or sim coverage for each supported surface; record a no-op
  finding for surfaces modelselect does not contribute to.
- Keep all older hosts on the current session action and status path.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). These machine-chat surfaces are canary-only at the time of
  writing; remove the `-canary` postfix and set a stable floor once they
  graduate.

## Capabilities

### New Capabilities

- `machine-chat-extension-audit`: which machine-chat surfaces modelselect
  adopts and which are recorded as no-op.

### Modified Capabilities

- `modelselect-session-action`: the pick action is scoped to the machine that
  owns the chat when the host provides machine identity.

## Impact

- `openchamber-modelselect/service/src/`, `manifest`, service tests and sim
  scenarios for machine-targeted requests.

## Out of Scope

- Adding new machine UI, tool cards, logos or UI blocks.
- Changing routing or quota computation.
- Changing how local (non-machine) sessions pick models.

@33@