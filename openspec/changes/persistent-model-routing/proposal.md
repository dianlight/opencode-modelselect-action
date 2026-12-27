# Proposal

## Why

OpenCode v2.6.7 extends the `Persistent` variant to Responses API models that
support it, keeping the agent working through a task to a verified result.
The modelselect plugin currently routes each turn independently and has no
concept of a persistent model session; it cannot yet leverage the persistent
variant or fail over gracefully when it is unavailable.

## What Changes

- Add persistent model routing support to the `auto-*` virtual anchors so a
  persistent session can be requested when the resolved concrete model supports
  the `Persistent` variant.
- Fail over to the next concrete model in the ranked chain when the persistent
  variant is not available on the current candidate.
- Keep the routing decision recorded in status (`source` gains the persistent
  marker) without persisting it as a pick or override.

## Out of Scope

- Implementing the persistent variant in OpenCode itself.
- Changing compaction or retry behavior.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.3-canary.20261223.68`.
- Stable: OpenChamber `>=2.11.2`.

## Capabilities

### New Capabilities

- `persistent-model-routing`: defines how the plugin selects and fails over
  persistent-capable models.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js` routing and failover paths.
- `plugin/src/proxy.js` candidate selection.
- `openchamber-modelselect/service/src/` status reporting.
