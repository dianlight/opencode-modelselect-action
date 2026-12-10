# Proposal

## Why

OpenChamber canary `2.9.2-canary.20261209.52` and stable `v2.9.1` (released
2026-12-09) carry agent-tool host support for paired machines: agent tools accept
`machines.list`, a machine `target` and a `waitingOn` session, and the host routes
agent actions to the paired machine that runs the session.

The extension's agent tool flows (`plugin-tool-invocation`, workflows,
`agent-run-project-actions`) still assume the local machine. With the host able to
route, status sources, quota providers and workflow runners must follow the machine
a session runs on instead of re-deriving it locally.

## What Changes

- Let agent tool invocations carry a machine target resolved from the host.
- Route status / quota / workflow follow-ups to the machine that owns the session.
- Keep the local path as the default for single-machine setups.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261209.52`.
- Stable: OpenChamber `>=2.9.1` (released 2026-12-09, carries the agent-tool machine
  routing surface).

## Capabilities

### New Capabilities

- `agent-tool-machine-routing`: agent tool actions route through the host to the
  paired machine that owns the session.

### Modified Capabilities

- `provider-model-selection`: delivery state and budget follow the machine a session
  runs on.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, workflows docs.

## Out of Scope

- Changing machine enrollment or pairing UX.
- Changing model routing itself.

## Minimum OpenCode version

- `>=2.4.6`, bundled or external (released 2026-12-08, carries the agent-tool machine
  target contract).
