# Design

## Context

See `proposal.md` for motivation. The relevant host surface must be available at
the declared minimum version. The shipped code lives in `plugin/src/` and
`openchamber-modelselect/`; the extension host integration owns the runtime
boundary.

## Goals / Non-Goals

**Goals:**

- Define the TUI plugin runtime registration surface.
- Define alarm forwarding from the workerd runtime.

**Non-Goals:**

- Implementing TUI layout for the modelselect panel.
- Changing host-side alarm semantics.

## Decisions

- Defer to the host runtime contract — alternatives: local client-side alarm handling (rejected, bypasses host cancellation).
- Forward alarms as host events rather than letting the extension poll — alternatives: polling (rejected, less deterministic).

## Risks / Trade-offs

- Runtime surface may still move between canary builds — pin the canary floor.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in
`tasks.md`, verify the sim suite passes, then archive the change.

## Open Questions

(none)
