# Proposal

## Why

OpenCode 2.6.0 exposes MCP server skills (`<server>:<skill>`) without a flag.
The existing `adopt-mcp-server-skills` change can be finalized now that the
feature is stable rather than experimental.

## What Changes

- Remove experimental gating from MCP server skill adoption.
- Finalize the `adopt-mcp-server-skills` change artifacts.
- Update docs to reflect stable status.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `mcp-server-skills`: stable, no experimental flag.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Adding new MCP server skill types.
