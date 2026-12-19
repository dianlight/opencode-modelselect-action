# Proposal

## Why

OpenCode 2.6.0 lets connected MCP servers expose their own skills as
`<server>:<skill>` without a flag. The modelselect plugin and extension do not
yet account for MCP-provided skills in routing or context, so routed sessions
can miss available MCP skills.

## What Changes

- Discover MCP server skills and include them in the context used for routing
  and agent instructions where relevant.
- Keep the skill namespace intact (`<server>:<skill>`).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `mcp-server-skill-awareness`: MCP-provided skills are visible to routing.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, tests.

## Out of Scope

- Installing or configuring MCP servers.
