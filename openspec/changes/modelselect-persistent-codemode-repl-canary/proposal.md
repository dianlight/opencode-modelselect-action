# Proposal

## Why

OpenCode v2.6.4 guides experimental persistent Code Mode REPL sessions to keep intermediate results in variables instead of returning large values and logs into conversation context. Modelselect's Code Mode routing does not yet exploit persistent REPL state, so it can spend context on intermediate results that the REPL already holds.

## What Changes

- Detect persistent Code Mode REPL support.
- Keep intermediate results in REPL variables and return only the final verified result.
- Preserve REPL state across turns while supported, and clear it at session end.
- Add tests for state reuse and cleanup.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.12.2-canary.20261227.73`.

## Capabilities

### New Capabilities

- `persistent-codemode-repl`: modelselect uses REPL state instead of replaying intermediate values into context.

### Modified Capabilities

- `modelselect-tool-output`: intermediate Code Mode values stay out of the conversation.

## Impact

- `plugin/src/` Code Mode routing.
- Shared core session state.
- Tests and sim scenarios for REPL reuse.

## Out of Scope

- Changing OpenCode's REPL runtime.
- Making the REPL persistent on hosts that do not support it.
