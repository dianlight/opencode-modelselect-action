# Proposal

## Why

OpenChamber canary `2.9.2-canary.20261209.52` (built from commit `41d26cf`,
2026-12-08) ships the host capability that an extension can ask the user to pick a
model in the app's own picker (`feat(extensions): Extensions can ask the user to
pick a model in the app's own picker (#8403)`). The OpenCode `v2.5.0` changelog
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
- Keep a fail-soft path for hosts below the canary floor.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261209.52`.
- Stable: none yet — no stable release carries the capability.

## Capabilities

### New Capabilities

- `extension-model-picker-request-canary`: extensions can ask the user to pick a
  model through the host's picker. Canary-only: the suffix marks the spec as
  implementable with a canary OpenChamber update only and is renamed once the
  capability ships in a stable release.

### Modified Capabilities

(none)

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, extension README.

## Out of Scope

- Changing the picker UI or model ranking.
- Answering the ask programmatically from the plugin.
