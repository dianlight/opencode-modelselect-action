# Proposal

## Why

OpenCode 2.6.7 makes the `Persistent` variant available on Responses API models
that support it, keeping the agent working through a task to a verified result.
The modelselect plugin routes many Responses-API models via Rosetta. Surfacing
the persistent variant could improve long-running task completion for those models.

## What Changes

- Expose the `Persistent` variant for Responses API models in the routing chain
  when the model supports it.
- Add variant handling in the model picker and routing flow.
- Update docs/routing-flow.md for variant-aware routing.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `persistent-variant-routing`: persistent mode for Responses API models.

## Impact

- `plugin/src/`, `core/`, `openchamber-modelselect/`, tests, docs.

## Out of Scope

- Changing model scoring or ranking.
