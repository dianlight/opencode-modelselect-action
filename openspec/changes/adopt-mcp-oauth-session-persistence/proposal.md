# Proposal

## Why

OpenCode 2.6.7 keeps MCP OAuth sessions intact on refresh: invalidates refused
credentials in place after a 401, accepts `code` error fields, retries
`invalid_scope` without `scope`, and avoids starting new refreshes while
closing. The modelselect project has `mcp-remote-connection-pool` and MCP
resilience workarounds that can be simplified now that the refresh lifecycle
is more robust.

## What Changes

- Simplify MCP connection pool refresh handling to rely on OpenCode's
  improved OAuth session persistence.
- Remove refresh-reconnect workarounds that are no longer needed.
- Update MCP resilience adoption to use the stable refresh contract.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `mcp-connection-pool`: simplified refresh lifecycle.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing MCP server discovery or connection establishment.
