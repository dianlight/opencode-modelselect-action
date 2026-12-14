# Proposal

## Why

OpenChamber 2.10.0 (stable, 2026-12-11) moves a session to another machine,
carrying the conversation and uncommitted changes to tracked files, and
OpenCode 2.4.2 moves subagents with a moved session. Modelselect state keyed
by session or project (pick, host evidence, pending/wait state, marks) can
be lost or double-counted after such a move.

## What Changes

- Preserve modelselect pick and routing state across a session move to a new
  directory or machine.
- Re-key service state (host evidence, pending counts, wait summaries, marks)
  on move instead of dropping or duplicating it.
- Keep worker/subagent sessions excluded from counts after the move.
- Add a move-event test and update `docs/routing-flow.md` if ownership
  changes.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (session move shipped).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.4.2` (session move also moves subagents).

## Capabilities

### New Capabilities

- `session-move-routing-continuity`: routing state survives a session move.

### Modified Capabilities

- `modelselect-waits`: wait and pending state re-keys on move.

## Impact

- `openchamber-modelselect/service/src/main.js`, `plugin/src/v2.js`,
  tests, sim scenarios.
- Related to `session-move-subagent-follow` (subagents follow a move); this
  change covers modelselect-owned state and does not supersede it.

## Out of Scope

- Changing the host move implementation.
- Moving uncommitted changes or files.
