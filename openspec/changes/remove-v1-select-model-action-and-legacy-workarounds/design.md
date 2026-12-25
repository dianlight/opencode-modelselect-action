# Design

## Context

The v1 select-model action and a set of legacy workarounds predate the v2 action, plugin, and extension. With v2 as the sole surface, these paths are dead weight and a source of drift.

## Goals / Non-Goals

**Goals:**
- Delete v1 action and root shim.
- Delete legacy compat paths listed in the proposal.
- Update docs and scope records.

**Non-Goals:**
- Changing routing/scoring semantics.
- Adding new surfaces.

## Decisions

- Remove, do not deprecate further: v1 already deprecated; final removal now.
- Keep `auto-rosetta` and specialized model-type anchors; remove only `auto-free-first`/`auto-go-first`.
- Protocol must be explicit; no chat/openai-compatible aliasing.
- Host detection relies on connection events only; no synthetic key or polling.

## Migration Plan

1. Remove `github-action/` and root `action.yml`.
2. Strip legacy compat from `core/` and v2 action.
3. Remove anchors and workarounds from plugin + extension.
4. Rebuild shared core + extension bundles.
5. Update sim scenarios and tests.
6. Update docs/AGENTS/SCOPE.
7. Run sim + tests; archive change when green.

## Risks

- Breaking change for downstream `@v1` consumers; mitigation: deprecation window + migration note.
- Sim scenarios and tests reference removed anchors/surfaces; must be updated in same change.
- Shared core vendoring (`plugin/src/shared/core`) must be rebuilt; bundle staleness checks.
