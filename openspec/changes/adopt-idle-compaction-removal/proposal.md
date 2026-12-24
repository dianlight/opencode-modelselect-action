# Proposal

## Why

OpenCode 2.6.7 removes the opt-in `idle_compaction` experiment. If the
modelselect project references it, the reference must be removed or migrated
to the now-stable compaction behavior.

## What Changes

- Audit all `idle_compaction` references in plugin, extension, and core.
- Remove experimental gating or migrate to stable compaction surface.
- Update configuration documentation.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `compaction`: aligned with stable surface (no idle_compaction experiment).

## Impact

- `plugin/src/`, `openchamber-modelselect/`, `core/`, tests, docs.

## Out of Scope

- Changing compaction thresholds or buffer settings.
