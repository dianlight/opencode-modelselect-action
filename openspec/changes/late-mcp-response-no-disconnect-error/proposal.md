# Proposal

## Why

OpenCode 2.6.3 keeps late MCP responses from surfacing as disconnect errors (v2.4.5: "When an MCP server drops, its tools stay available and reconnect on the next call"). The modelselect waits guidance still instructs agents to re-arm waits, causing redundant wait registrations and extra turns. This spec ensures late MCP responses are handled cleanly without triggering disconnect errors or forcing re-arm.

## What Changes

- Do not surface late MCP responses as disconnect errors when the server reconnects on the next call.
- Keep MCP tools available through dropped connections; tools stay listed, the next call reconnects, and failed first starts retry.
- Remove re-arm instructions from wait guidance when the host already wakes the session (aligned with `waits-stop-re-arm-wait-canary`).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1-canary.20261219.64`.
- Stable: `@openchamber/sdk` `>=2.11.1`.

## Capabilities

### Modified Capabilities

- `modelselect-waits`: wait guidance no longer asks agents to re-arm waits that already wake them.
- `mcp_resilience`: MCP servers stay usable through dropped connections; tools stay listed, the next call reconnects.

## Impact

- `plugin/src/` wait guidance, `openchamber-modelselect/service/src/`, tests and sim scenarios.

## Out of Scope

- Changing when waits fire.
- Changing wake delivery.
- Host wait UI.
