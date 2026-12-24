# Proposal

## Why

OpenCode 2.6.0 raises default subagent nesting from 1 to 2 and allows
`general` to spawn child subagents. Local sessions can also create and message
other sessions directly without enabling a flag. The modelselect project may
have workarounds for subagent depth limits that can now be relaxed.

## What Changes

- Audit subagent depth-limit handling in plugin and extension.
- Relax or remove depth-limit workarounds now that 2 levels are default.
- Update session-creation paths that gated on experimental flags.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `subagent-nesting`: aligned with 2-level default.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing subagent model selection or routing.
