# Design

> **Superseded (2026-12-14):** folded into `waiting-on-reason-host-signals`.
> The "host process-state events" this design assumed do not exist as a
> literal starting/running/idle-stopped event in the released SDK (`2.8.2`
> exposes only `sessions.status` idle|busy|waiting and turn/session events).
> The released `2.10.0` `waitingOn` signal is the host source of truth
> instead; see that change's design. Do not implement this design separately.

## Context

See `proposal.md` for motivation. The relevant host surface must be available at
the declared minimum version. The shipped code lives in `openchamber-modelselect/service/src/`
agent wait paths and `plugin/src/` dispatch guards; the service remains the only
owner of file I/O and the panel talks to it through `panel/src/api.js`.

## Goals / Non-Goals

**Goals:**

- Distinguish a starting agent process (within its start window) from a failed one.
- Resolve parent waits when a subagent process stops idle.

**Non-Goals:**

- Changing Claude Agent process management itself.
- Rendering a process list in the status section.

## Decisions

- Trust the host's process-state events as the source of truth for start and stop
  transitions — alternatives: wall-clock heuristics on the extension side
  (rejected, drift with Claude Code renames).
- Reuse the agent-owned model layer for post-restart resolution — alternatives:
  re-derive from prompt text (rejected, loses ownership).

## Risks / Trade-offs

- Hosts below the floor lack start-window reporting → gate on the canary floor.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in
`tasks.md`, verify `npm run sim` passes, then archive the change.

## Open Questions

(none)
