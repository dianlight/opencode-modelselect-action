# Design

## Context

The service derives waiting labels from permission/form events and agent-page
workarounds. OpenChamber 2.10.0 supplies `waitingOn` in status and send
signals, plus tool `target` and `waitingOn`. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Prefer the host reason in status and wait summaries.
- Keep the existing wait wire contract and row budget.
- Remove the need to infer a reason when the host supplies one.

**Non-Goals:**

- Changing host permission or page UI.
- Marking stable waiting specs outdated.

## Decisions

1. **Host reason is authoritative.** The plugin forwards `waitingOn` to the
   service session event stream; the service stores it as the current session
   reason and clears it when the host stops reporting it.
2. **Local state remains independent.** Latch and sync checks still answer from
   request state plus live reads; the host reason only changes the summary text.
3. **Capability detection is fail-soft.** Without the host signal, existing
   event-derived reasons continue to work.
4. **Subagent lifecycle is a waiting reason, not a process contract.**
   `agent-process-lifecycle` is superseded by this change: released hosts
   expose no literal starting/running/idle-stopped process event, so
   starting = host reports waiting-on-subagent, idle-stopped = host clears
   it. No wall-clock start-window heuristic on the extension side.

## Risks / Trade-offs

- [Host reason arrives after a wait check] → the next session status refresh
  updates the summary; no wait state is persisted.
- [Flow drift] → update `docs/routing-flow.md` with the waiting source boundary.

## Migration Plan

Add canary and older-host fixtures, verify the wait wire contract, rebuild the
extension bundle. Rollback stops consuming the host reason and returns to event
inference.
