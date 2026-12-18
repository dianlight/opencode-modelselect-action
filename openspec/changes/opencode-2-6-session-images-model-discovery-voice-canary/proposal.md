# Proposal

## Why

OpenChamber canary `2.10.3-canary.20261218.63` upgrades to OpenCode 2.6 and integrates session images, model discovery and voice. The plugin's routing and model catalog assumptions need to account for the new session image, discovery and voice model surfaces.

## What Changes

- Adopt OpenCode 2.6 model discovery for the routing catalog where the host exposes it.
- Handle session image models and voice models in routing classification without breaking text routing.
- Keep existing OpenCode 2.x behavior on hosts that do not surface the new model types.
- Add tests for discovery-provided models, image/voice model classification and old-host fallback.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.3-canary.20261218.63`.
- Stable: none. This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`opencode-2-6-model-surfaces`: routing recognizes OpenCode 2.6 model discovery, session image and voice model surfaces.

### Modified Capabilities

- `provider-model-selection`: model classification includes discovered and media/voice model types.

## Impact

`plugin/src/`, `openchamber-modelselect/service/src/`, routing catalog tests.

## Out of Scope

- Changing text-only model ordering.
- Host voice UI.
- Generating media.
