# Proposal

## Why

OpenChamber 2.10.0 (stable) lets a tool card open its extension's panel with
`card.open`. The modelselect pick card currently shows the pick but gives the
user no contract-supported way to reach the Models tab from that card.

## What Changes

- Add a panel-open action to the modelselect tool card using `card.open`.
- Carry the session's task type and tier into the opened panel context.
- Fail softly when the card surface or host lacks `card.open`.
- Keep the card's read-only summary and host-owned rendering unchanged.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (tool cards can open an extension panel with `card.open`).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.

## Capabilities

### New Capabilities

- `modelselect-tool-card-panel-open-canary`: opening the modelselect panel from a
  tool card with task context.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js`, `openchamber-modelselect/package.json`, panel context
  handling, manifest tests and README.
- Extends the active `modelselect-pick-tool-card` work without superseding it.

## Out of Scope

- Changing the pick card's fields or host rendering.
- Adding new panel tabs.
- Changing model ranking.
