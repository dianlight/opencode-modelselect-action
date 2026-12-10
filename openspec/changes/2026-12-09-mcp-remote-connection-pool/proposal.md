# Proposal

## Why

OpenCode `v2.5.0` (released 2026-12-09) makes remote MCP servers share one
connection across all open OpenCode directories instead of opening one per
directory, which with many directories open added up to hundreds of connections.
`pool: false` opts out per server.

The modelselect quota provider and MCP event sources subscribe per session; with
the pool, subscriptions must follow the shared connection lifecycle instead of
assuming a fresh connection per session.

## What Changes

- Treat remote MCP servers as pooled by default in the quota/MCP event sources.
- Honor `pool: false` per server when configured.
- Keep the per-session fallback for hosts below the OpenCode floor.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261209.52`.
- Stable: none yet — no stable OpenChamber release carries the pooled-MCP
  surface (stable `>=2.9.1` still bundles Open Code `2.4.6`). The floor for
  stable adopters is Open Code `>=2.5.0` only.
- Minimum Open Code: `>=2.5.0` (released 2026-12-09).

## Capabilities

### New Capabilities

- `mcp-remote-connection-pool`: remote MCP connections are pooled across sessions.

### Modified Capabilities

- `opencode-mcp-events-quota`: MCP event sources consume pooled connections.

## Impact

- `openchamber-modelselect/service/src/`, `plugin/src/`.

## Out of Scope

- Changing MCP server configuration handling.
- Host connection implementation.
- Sending MCP events or adding new event providers.
