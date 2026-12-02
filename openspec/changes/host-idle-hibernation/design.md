# Design

## Context

See `proposal.md` for motivation. The relevant host surface must be available at
the declared minimum version. The shipped code lives in
`openchamber-modelselect/service/src/` wake registration; `core/` holds the wake
source interface shared with the plugin, and the service remains the only owner of
file I/O.

## Goals / Non-Goals

**Goals:**

- Register extension wake sources as hibernation-aware.
- Hold delivery on a hibernating session and resume through host wake.

**Non-Goals:**

- Changing host scheduling or wake dispatch internals.

## Decisions

- Prefer host hibernation over extension timers — alternatives: keep local timers
  (rejected, fights the host's idle suspension).

## Risks / Trade-offs

- Hosts below the floor cannot hibernate → gate on the canary floor.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in
`tasks.md`, verify `npm run sim` passes, then archive the change.

## Open Questions

(none)
