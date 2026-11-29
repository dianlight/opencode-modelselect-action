# Proposal

## Why

OpenCode 2.4.x, delivered through OpenChamber stable 2.8.1 and the 2.8.2-canary
line, exposes the `@opentui/core` / `@opentui/solid` 0.8.0 plugin runtime and the
`@opentui/sdk/workerd` alarm forwarding surface. The modelselect plugin currently
has no contract for running inside the TUI or for receiving alarms from it.

## What Changes

- Specify the TUI plugin runtime surface an extension can register against.
- Specify alarm forwarding through the workerd runtime.

## Out of Scope

- Implementing TUI host layout for the modelselect panel.
- Changing host-side alarm semantics.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.2-canary.20261129.35`.
- Stable: OpenChamber `>=2.8.1`.

## Capabilities

### New Capabilities

- `tui-plugin-runtime`: defines the TUI plugin runtime surface and the alarm forwarding contract.

### Modified Capabilities

(none)

## Impact

- `plugin/src/` TUI entry points
- `openchamber-modelselect/` extension host integration
