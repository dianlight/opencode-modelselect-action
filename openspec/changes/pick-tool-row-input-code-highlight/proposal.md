# Proposal

## Why

OpenChamber 2.10.0 (stable, 2026-12-11) lets a tool row highlight its code
with `inputCode` and hide the default preview with `hideInputPreview`. The
modelselect pick tool row currently shows only the default preview, so the
routing decision (task, tier, model) is hard to scan in a running chat.

## What Changes

- Emit `inputCode` for the modelselect pick tool row when the host supports
  it, carrying the concise pick line.
- Use `hideInputPreview` where the default preview duplicates the pick card.
- Fail softly on hosts below the floor, keeping current rendering.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (tool-row `inputCode`/`hideInputPreview` shipped).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.

## Capabilities

### New Capabilities

- `pick-tool-row-highlight`: the pick tool row highlights its code and can
  suppress the duplicate default preview.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js` tool contribution, panel/service rendering if shared,
  tests and README.
- Extends `modelselect-pick-tool-card`; compatible with
  `modelselect-tool-card-panel-open`.

## Out of Scope

- Changing pick computation or model ranking.
- Changing the pick card fields or host rendering beyond row highlighting.
