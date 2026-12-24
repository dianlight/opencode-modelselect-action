# Proposal

## Why

OpenCode 2.6.0 moves GUI plugins to Psychoscript ahead of stable; old
Electron and legacy GUI plugins now run on Psychoscript. The modelselect
extension already has a `gui-experimental-psychoscript-migration` spec.
This proposal finalizes the migration now that the runtime is approaching
stable.

## What Changes

- Complete the migration from Electron/SolidJS GUI plugins to Psychoscript.
- Update imports from `@opencode/plugin/gui*` to `@opencode/plugin/gui-experimental/*`.
- Adapt to `GET /api/plugin/gui` returning local paths instead of `code`.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `gui-plugin-runtime`: Psychoscript as sole runtime.

## Impact

- `openchamber-modelselect/`, tests, docs.

## Out of Scope

- Adding new GUI plugin features.
