# Proposal

## Why

OpenCode 2.6.0 forwards `context.signal` to Promise tools. The modelselect
plugin wraps tool calls and currently does not propagate cancellation, so a
cancelled request can keep running and waste quota.

## What Changes

- Propagate `context.signal` through the plugin's wrapped tool calls and proxy
  requests.
- Abort in-flight routing work when the signal fires.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `plugin-tool-invocation`: wrapped tools honor cancellation.

## Impact

- `plugin/src/`, tests.

## Out of Scope

- Changing routing decisions.
