# Proposal

> **Superseded (2026-12-14):** folded into `waiting-on-reason-host-signals`.
> The released OpenChamber `>=2.10.0` host reports `waitingOn` in
> `session.status`/`session.send` (and agent-tool `target`/`waitingOn`), so a
> standalone agent-process lifecycle contract is no longer needed: starting
> and idle-stopped subagent states are host-reported waiting reasons under
> that change. The requirements below live on there; do not implement this
> change separately or archive it on its own.

## Why

The daily canary `OpenChamber Canary 2.8.2-canary.20261130.37` (nightly of main,
built on OpenCode `2.4.3`) ships the Claude Agent process lifecycle work from the
OpenCode `v2.4.3` changelog: subagent processes now stop automatically once the
subagent goes idle, and the Claude Agent waits up to 60 seconds for its process to
start after Claude Code renames or retires a model. The modelselect extension's
agent surfaces — agent pages, lead-model agreement, Work Status agent rows and
wait checks — predate that lifecycle and assume a process that is either running
or gone.

## What Changes

- Add an agent-process lifecycle contract the host can use to distinguish a
  starting agent process (inside its start window) from a failed one.
- Let wait checks treat a starting process as pending instead of failed, and treat
  an idle-stopped subagent process as finished for the parent's wait.
- Keep the agent-owned model rules (`2026-11-26-agent-model-ownership`) and the
  lead agreement (`lead-model-agreement-before-dispatch`) valid across
  process restarts and model renames.

## Out of Scope

- Changing Claude Agent process management itself.
- Rendering a process list in the status section.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.2-canary.20261130.37`.
- Stable: OpenChamber `>=2.8.2`.

## Capabilities

### New Capabilities

- `agent-process-lifecycle`: defines how extensions observe an agent process's
  starting, running and idle-stopped states.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/` agent wait and status paths.
- `plugin/src/` agent dispatch guards.
