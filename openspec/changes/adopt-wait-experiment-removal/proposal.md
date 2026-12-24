# Proposal

## Why

OpenCode 2.6.7 removes the opt-in `wait` experiment entirely. The modelselect
project has extensive wait-related functionality (`modelselect-waits` spec,
`waits-stop-re-arm-wait` change, wait-wake delivery). If the `wait` experiment
is removed rather than graduated, these features may break or need re-implementation
against the now-stable (or absent) wait surface. This is the highest-risk item
from the canary check and needs investigation before other wait changes proceed.

## What Changes

- Audit all `wait` experiment references in plugin, extension, and core.
- Determine whether wait functionality is removed or graduated to stable.
- If removed: re-implement wait features against the stable surface or remove them.
- If graduated: remove experimental gating and finalize.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `modelselect-waits`: wait surface audit and migration.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, `core/`, tests, docs.

## Out of Scope

- Adding new wait features beyond what currently exists.
