# Design

## Context

See `proposal.md` for motivation. The virtual anchors `auto-free-first` and `auto-go-first` are registered in `plugin/src/v2.js` (constants `VIRTUAL_FREE`, `VIRTUAL_GO`, array `VIRTUAL_MODELS`, registration in `registerVirtual`), pinned via `preferenceForVirtualId`, and referenced across the extension, sim, workflows, docs, and tests. `auto-rosetta` and the specialized anchors already cover the same routing needs.

## Goals / Non-Goals

**Goals:**
- Mark both anchors deprecated (docs/labels + runtime warning) while keeping them selectable.
- Plan the full removal and cleanup of all references.

**Non-Goals:**
- Removing the anchors in this change (deferred to a follow-up).
- Changing routing behavior for `auto-rosetta` or specialized anchors.

## Decisions

1. **Keep selectable, add warning.** Rather than hiding the anchors (breaking), keep them in the picker and emit a console/status warning. This gives users a migration window.
2. **Deprecation label in registration name.** Append "(deprecated)" to the model display name in `registerVirtual` so the picker surfaces it.
3. **Single warning per session.** Use a `Set` of warned session IDs to avoid spamming logs.

## Risks / Trade-offs

- [Risk] Users may ignore the warning → Mitigation: clear migration guidance in docs pointing to `auto-rosetta`.
- [Risk] Tests referencing the anchors may need updates → Mitigation: tests remain valid during deprecation; cleanup happens in removal change.

## Migration Plan

1. Mark deprecated (this change's code step, done separately).
2. After a migration window, create a removal change that deletes constants, registration, preference pinning, tests, sim scenarios, and doc references.

## Open Questions

None.