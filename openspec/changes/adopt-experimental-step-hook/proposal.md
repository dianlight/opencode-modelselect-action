# Proposal

## Why

OpenCode 2.6.0 adds the `experimental.step` session hook for plugins, exposing
per-step lifecycle. The modelselect plugin currently infers step boundaries from
turn events, which is fragile and misses steps that do not emit turn events.

## What Changes

- Subscribe to `experimental.step` in the plugin and route model selection per
  step rather than per turn where a step hook is available.
- Keep turn-based routing as fallback for older hosts.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `step-aware-routing`: routing decisions can be made per OpenCode step.

## Impact

- `plugin/src/`, tests.

## Out of Scope

- Changing the routing algorithm.
- Removing turn-based routing.
