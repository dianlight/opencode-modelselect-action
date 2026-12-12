# Proposal

## Why

OpenChamber `2.10.0` (stable, 2026-12-11) ships the host capability that an extension can ask the user to pick a model in the app's own picker (`feat(extensions): Extensions can ask the user to pick a model in the app's own picker (#8403)`; SDK exports `pickModel` / `GuestModelPickerClient`). The OpenCode `v2.5.0` changelog
(2026-12-09) adds the matching `experimental.mcp.app.resource` and
`experimental.mcp.app.call` endpoints that turn such an ask into a first-class
extension flow.

The modelselect plugin resolves task-type + tier picks itself and fails hard when
no entry exists. There is no sanctioned host surface for "the user should choose
now", so flows that need a human decision improvise outside the contract.

## What Changes

- Add an extension ask flow: the plugin asks the host to open the user picker for a
  task class / tier, the host collects the answer, the plugin records it as a pick.
- Keep the modelselect pick as the answer source when one lands automatically.
- Keep a fail-soft path for hosts below the floor.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (model picker request surface shipped).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261209.52`.

## Capabilities

### New Capabilities

- `extension-model-picker-request-canary`: extensions can ask the user to pick a
  model through the host's picker.

### Modified Capabilities

(none)

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, extension README.

## Out of Scope

- Changing the picker UI or model ranking.
- Answering the ask programmatically from the plugin.
