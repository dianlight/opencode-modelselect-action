# Proposal

## Why

OpenCode 2.5.0 treats Copilot `user_request_timeout` as a request that is too
large, so compaction shrinks it instead of retrying the same oversized
request. The modelselect timeout classification can retry or fail over on
the same request shape, burning turns without shrinking it.

## What Changes

- Classify Copilot `user_request_timeout` as request-too-large /
  context-overflow in the failover decision table.
- Route such turns to the compaction/shrink path instead of same-request
  retry or model failover.
- Keep provider timeout handling unchanged for genuine stall timeouts.
- Update `docs/routing-flow.md` for the classification branch.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode 2.5.1, carrying 2.5.0).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.5.0`.

## Capabilities

### New Capabilities

- `copilot-timeout-overflow-classification`: Copilot
  `user_request_timeout` routes to shrink/compaction, not retry.

### Modified Capabilities

- `fluid-virtual-failover`: overflow classification gains the Copilot
  user-request-timeout input.
- `provider-timeout-handling`: stall timeouts stay distinct from
  request-too-large timeouts.

## Impact

- `core/failover.js`, `plugin/src/v2.js`, `plugin/src/proxy.js`, vendored
  core copies, sim scenarios.

## Out of Scope

- Changing compaction sizing.
- Changing provider timeout values.
