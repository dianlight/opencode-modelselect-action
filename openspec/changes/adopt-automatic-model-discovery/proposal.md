# Proposal

## Why

OpenCode 2.6.0 supports automatic model discovery for custom providers via
`providers.<id>.discovery`. The modelselect extension configures custom
providers but does not enable or consume discovery, so model lists go stale.

## What Changes

- Enable discovery for custom providers managed by the extension where
  supported.
- Refresh the model registry when discovery updates a provider's list.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `custom-provider-model-discovery`: custom provider models stay current.

## Impact

- `openchamber-modelselect/service/src/`, `core/`, tests.

## Out of Scope

- Implementing provider-specific discovery protocols.
