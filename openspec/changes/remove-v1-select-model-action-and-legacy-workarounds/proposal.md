# Proposal

## Why

The v1 select-model action (`github-action/` + root `action.yml`) is deprecated and superseded by the v2 action (`github-action-v2/`) plus the plugin and extension. Continuing to ship, vendor, and test the v1 surface keeps a duplicate implementation of routing decisions alive, forces `core/` consumers to maintain legacy compatibility paths (flat catalog rows, global `*` latch, deprecated anchors, protocol aliasing, synthetic-key/host-detection polling, secret persistence workarounds), and blocks cleanup of the maintenance/audit tooling that still references them.

## What Changes

- Remove `github-action/` (v1) entirely and the root `action.yml` shim.
- Remove legacy v2 task-table loading and flat legacy catalog-row compat from `core/` and the v2 action.
- Remove the legacy global `*` latch from failover/routing.
- Remove deprecated `auto-free-first` / `auto-go-first` virtual anchors (keep `auto-rosetta` and specialized model-type anchors).
- Remove chat/openai-compatible protocol aliasing; require explicit protocol.
- Remove the secret-persistence workaround.
- Remove the status-polling workaround.
- Remove connection-driven host-detection polling and synthetic-key server locating.
- Keep v2 action + plugin + extension as sole surfaces.
- Update `docs/routing-flow.md`, `AGENTS.md`, `SCOPE.md`.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- Routing surfaces: sole v2 surface; legacy paths deleted.

## Impact

- `github-action/`, root `action.yml`.
- `core/` (registry, catalog, routing, failover, chain).
- `github-action-v2/` (legacy task-table loading).
- `plugin/` (anchors, protocol aliasing, latches, workarounds).
- `openchamber-modelselect/` (host detection, status polling, synthetic key, secret persistence).
- `sim/`, tests referencing removed surfaces.
- Docs: `docs/routing-flow.md`, `AGENTS.md`, `SCOPE.md`.

## Migration

- Existing `@v1` consumers migrate to the v2 action (`github-action-v2/` / root `action-v2.yml`) or the plugin.
- Deprecated anchors `auto-free-first`/`auto-go-first` users migrate to `auto-rosetta` or a specialized anchor.
- Remove v1-derived inputs from workflows; update `.github/sync.yml` cleanup.

## Risks

- Breaking change for downstream `@v1` consumers; mitigation: deprecation window + migration note.
- Sim scenarios and tests reference removed anchors/surfaces; must be updated in same change.
- Shared core vendoring (`plugin/src/shared/core`) must be rebuilt; bundle staleness checks.
- Host detection without synthetic key requires connection events reliable (already adopted).

## Out of Scope

- Changing model scoring or ranking pipeline.
- Adding new surfaces or anchors.
- Voice input / microphone capabilities.
