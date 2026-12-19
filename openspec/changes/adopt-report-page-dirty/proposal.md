# Proposal

## Why

OpenChamber 2.10.2 adds `reportPageDirty()` so a full-screen editor can ask
before closing with unsaved changes. The modelselect full-page view and any
editor-like surfaces do not guard against losing unsaved input.

## What Changes

- Call `reportPageDirty()` from the modelselect full-page view when there are
  unsaved changes.
- Clear the dirty flag on save or discard.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2`.
- Stable: `@openchamber/sdk` `>=2.10.2`.

## Capabilities

### New Capabilities

- `unsaved-changes-guard`: full-page modelselect view guards unsaved input.

## Impact

- `openchamber-modelselect/panel/src/`, tests.

## Out of Scope

- Adding new editors.
