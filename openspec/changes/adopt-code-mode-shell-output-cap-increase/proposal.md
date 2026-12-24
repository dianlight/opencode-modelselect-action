# Proposal

## Why

OpenCode 2.6.7 raises the Code Mode `tools.shell` output cap to 1 MiB and
removes its line cap. The modelselect project truncates or caps shell output
in proxy and tool-card surfaces. With the higher cap, these workarounds can
be relaxed or removed.

## What Changes

- Raise or remove shell output caps in plugin proxy and tool-card surfaces
  to align with the new 1 MiB limit.
- Remove line-cap workarounds that are no longer needed.
- Update tests for the new output sizes.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `shell-output-handling`: aligned with 1 MiB cap.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing shell command execution or sandboxing.
