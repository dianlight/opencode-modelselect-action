# Proposal

## Why

OpenChamber 2.10.0 (stable) lets extensions read Project Knowledge plans and todos.
The plugin currently detects task type from the prompt and cached agent docs
only, so a saved plan that already states the task class is ignored.

## What Changes

- Read the project's current plan and todo text through the host SDK when the
  host surface is available.
- Use the text as a routing hint for task-type detection, behind the existing
  task-type precedence and agent-task map.
- Record the hint source in the pick without persisting plan or todo text in
  modelselect caches.
- Fall back to the existing prompt and agent-doc detection below the floor.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (SDK exports `GuestKnowledge*` / Project Knowledge reads).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.

## Capabilities

### New Capabilities

- `knowledge-plan-routing-context-canary`: Project Knowledge plans and todos as
  routing hints.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js`, `plugin/src/shared/`, `openchamber-modelselect/service/`,
  tests and README.
- `docs/routing-flow.md` if the hint changes the routing owner boundary.

## Out of Scope

- Writing plans or todos.
- Changing task rankings or score weights.
- Adding a new extension panel.
