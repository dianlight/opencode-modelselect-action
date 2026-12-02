# Design

## Context

See `proposal.md` for motivation. The relevant host surface must be available at
the declared minimum version. The shipped code lives in `plugin/src/` tool context
and dispatch paths; the service remains the only owner of file I/O and the panel
talks to it through `panel/src/api.js`.

## Goals / Non-Goals

**Goals:**

- Route nested tool calls through the same validation, hook and permission path.

**Non-Goals:**

- Changing the host's permission UI.
- Tool results that require human input mid-call.

## Decisions

- Model `context.tool.call` as an async, permission-checked, hook-observed call —
  alternatives: fire-and-forget (rejected, loses validation).

## Risks / Trade-offs

- Hosts below the floor lack `context.tool.call` → gate on the canary floor.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in
`tasks.md`, verify `npm run sim` passes, then archive the change.

## Open Questions

(none)
