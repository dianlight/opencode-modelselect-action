# Proposal

## Why

OpenCode v2.6.7 raises the Code Mode `tools.shell` output cap to 1 MiB and removes its line cap. Modelselect's tool-output budgeting still assumes the smaller, line-capped output, so large shell results can be truncated early or consume more context than the budget intended.

## What Changes

- Update the Code Mode tool-output budget and truncation assumptions for the 1 MiB cap and the removed line cap.
- Keep the context-window guard and the shared truncation marker that points at the saved full output.
- Add tests for large multi-line output, the saved-output marker, and the context guard.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.11.2`.

## Capabilities

### New Capabilities

- `codemode-output-budget`: how modelselect budgets, truncates and references Code Mode shell output.

### Modified Capabilities

- `modelselect-tool-output`: large Code Mode results follow the new cap.

## Impact

- `plugin/src/` proxy and routing output handling.
- `openchamber-modelselect/service/src/` status aggregation.
- Tests and sim scenarios for large tool output.

## Out of Scope

- Changing OpenCode's output cap.
- Shell command execution or permission behavior.
