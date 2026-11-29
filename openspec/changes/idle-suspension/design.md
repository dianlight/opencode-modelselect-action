# Design

## Context

See `proposal.md` for motivation. The relevant host surface must be available at
the declared minimum version. The shipped code lives in `openchamber-modelselect/service/src/main.js`;
the service remains the only owner of file I/O and the panel talks to it through
`panel/src/api.js`.

## Goals / Non-Goals

**Goals:**

- Specify suspension and resume semantics for idle sessions.
- Keep delivery and wait checks consistent with suspension.

**Non-Goals:**

- Changing how the host schedules or dispatches wakes.
- Changing the status section's row budget handling.

## Decisions

- Defer to host suspension semantics — alternatives: local TTL timers (rejected, races with host).
- Hold delivery while a session is suspended and resume on the host wake — alternatives: drop queued messages (rejected, loses user intent).

## Risks / Trade-offs

- Hosts without suspension support must keep running sessions — gate on the canary floor.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in
`tasks.md`, verify `npm run sim` passes, then archive the change.

## Open Questions

(none)
