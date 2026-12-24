# Proposal

## Why

OpenCode 2.2.1+ enables image generation by default when a connected provider
supports image models. The existing `adopt-image-generation-providers` change
can be finalized now that the feature is default rather than opt-in.

## What Changes

- Finalize image generation provider adoption against the default-enabled contract.
- Remove opt-in gating for image generation.
- Update model type routing for image models.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `image-generation-providers`: default-enabled, no opt-in.

## Impact

- `plugin/src/`, `core/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing image generation model scoring.
