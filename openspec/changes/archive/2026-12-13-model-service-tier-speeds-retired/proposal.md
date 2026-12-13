# Proposal

## Why

OpenCode `2.4.6` removed the experimental `model_speeds` flag, the `/speed` and
`/fast` commands, and the speed selector. The host therefore no longer exposes
service tiers as remembered speeds, which was the whole premise of the
`model-service-tier-speeds` spec. Keeping the spec would describe behavior no
current host provides.

## What Changes

- Retire the `model-service-tier-speeds` capability and its requirements.
- Keep canonical model ids and thinking variants; do not expect remembered
  service-tier speeds from the host.
- Record the retired behavior here for history.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode `2.5.1`, which has the speed
  surface removed).
- Minimum OpenCode: `>=2.4.6` (speed surface removed).

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

(none)

### Removed Capabilities

- `model-service-tier-speeds`

## Impact

- `openspec/specs/model-service-tier-speeds/` (removed).
- `core/catalog.js`, `plugin/src/v2.js`, `openchamber-modelselect/panel/src/models-tab.js`
  (no remembered-speed branch).

## Out of Scope

- Removing `service-tier-cost-estimates`, which reads service-tier prices and is
  independent of the removed speed selector.
- Changing model ranking or task-type tiers.
