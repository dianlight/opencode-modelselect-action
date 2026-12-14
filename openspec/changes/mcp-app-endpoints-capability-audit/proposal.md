# Proposal

## Why

OpenCode 2.5.0 adds experimental `experimental.mcp.app.resource` and
`experimental.mcp.app.call` endpoints, off unless `mcp_apps` is on.
Modelselect has no audit of whether MCP App exposure changes what its
plugin, proxy, or quota/MCP event sources observe, so enabling `mcp_apps`
on a host is currently an untested surface for this project.

## What Changes

- Audit the MCP App endpoints against the plugin and service surfaces:
  confirm no modelselect request shaping, tool catalog, or quota event
  assumptions break when `mcp_apps` is on.
- Record whether MCP App availability should appear in diagnostics or status
  as a capability signal, without adding UI-only work.
- Add a guarded test or sim scenario for the `mcp_apps`-on path if any
  observable behavior changes; otherwise record the no-op finding here.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode 2.5.1, carrying 2.5.0).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.5.0`, with `mcp_apps` enabled on the serving host.

## Capabilities

### New Capabilities

- `mcp-app-endpoint-compatibility`: modelselect behavior under MCP Apps is
  audited and pinned by test.

### Modified Capabilities

(none)

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/` diagnostics only if
  the audit finds an observable change; tests and sim scenarios.

## Out of Scope

- Building MCP App UI or rendering MCP Apps.
- Enabling `mcp_apps` by default.
- Changing MCP server configuration.
