# Proposal

## Why

OpenCode v2.4.5 removes the `mcp_resilience` flag: MCP servers now stay usable
through dropped connections, keep their tools listed, reconnect on the next
call, retry failed first starts, and start new sessions from a saved tool list.
A server that is gone (missing command, 404/410 URL) is dropped. The modelselect
quota provider currently subscribes to MCP events with a polling fallback and
checks the `protocol` setting before subscribing. Those guards are workarounds
for the old connection behavior.

## What Changes

- Declare the OpenCode floor `>=2.4.5`; the OpenChamber SDK floors are unknown
  because no canary or stable build observed yet carries OpenCode 2.4.5.
- Use the saved tool list for new sessions and refresh the quota event source
  from MCP event subscriptions without waiting for a slow first connection.
- Reconnect on the next call after a drop; do not treat a transient drop as a
  provider outage that latches free quota or triggers failover.
- Drop the `mcp_resilience` flag check and the protocol preflight when the
  serving OpenCode is at the floor; keep the old path below it.
- Remove a server from the quota source only on a definitive missing/404/410
  result, as the host does.

## Minimum OpenChamber SDK version

- Canary: unknown (no canary build observed carrying OpenCode 2.4.5).
- Stable: unknown (no stable release observed carrying OpenCode 2.4.5).
- Minimum OpenCode: `>=2.4.5`, bundled or external.

## Capabilities

### New Capabilities

- `mcp-resilience-adoption`: quota events follow the host's MCP resilience
  contract.

### Modified Capabilities

- `opencode-mcp-events-quota`: saved tool lists and reconnect replace the
  polling preflight.

## Impact

- `openchamber-modelselect/service/src/main.js`, `plugin/src/v2.js`.
- Tests under `openchamber-modelselect/test/`; sim scenarios under `sim/scenarios/service/`.

## Out of Scope

- Sending MCP events or adding new event providers.
- Host MCP connection implementation.
- UI changes.
