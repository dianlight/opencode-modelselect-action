# Proposal

## Why

OpenCode `v1.18.34` sends namespaced session and parent-session identity
headers with model requests. Modelselect currently keys quota latches and
failover episodes without that identity, so a subagent and its parent can share
a latch or episode incorrectly. Agent-scoped model ownership now makes the
distinction user-visible, including when model traffic goes through an external
shared OpenCode server.

## What Changes

- Declare the OpenCode floor (`>=1.18.34`) in the capability spec, for bundled
  and external OpenCode servers.
- Key quota latches and failover episodes by the namespaced session and
  parent-session identity when the headers are present.
- Keep the current fallback keying when headers are absent, and keep agent
  overrides and virtual anchors unchanged.
- Report the effective identity scope in session status and dedupe failover
  reports per scope.

## Out of Scope

- Changing host-side session identity generation or header names.
- Changing model ranking, task config, or quota rules themselves.
- UI changes and host fetch runtime.
- Persisting session identity as a model pick or override.

## Capabilities

### New Capabilities

- `failover-session-identity-scoping`: quota latches and failover episodes are
  scoped by namespaced session and parent-session identity.

### Modified Capabilities

- `agent-model-ownership`: identity scope complements the agent model layer.
- `fluid-virtual-failover`: episode keying uses identity scope; documented in
  `docs/routing-flow.md`.

## Impact

- `plugin/src/v2.js`, `plugin/src/proxy.js`, shared failover and latch helpers.
- `docs/routing-flow.md`, `plugin/README.md`, sim scenarios.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: `@openchamber/sdk` `>=2.8.2`.
- Minimum OpenCode: `>=1.18.34` for namespaced identity headers, bundled or
  external server.
