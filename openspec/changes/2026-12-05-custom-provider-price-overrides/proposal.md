# Proposal

## Why

OpenChamber v2.9.0 lets a custom provider model carry prices set by hand or
filled from the provider's model list. Modelselect's cost estimates currently
read only its own catalog data, so a user-priced custom provider shows a
generic or missing estimate in the status section. The host already has the
authoritative number; reading it removes a manual workaround and keeps custom
provider costs aligned with what the app charges.

## What Changes

- Read the host-provided input and output prices for custom provider models
  before falling back to the local catalog estimate.
- Keep manual prices authoritative over model-list-filled prices when the host
  exposes both.
- Show the effective price source in the status tooltip without adding new rows.
- Preserve the current behavior for providers with no host prices.
- Document the precedence in the extension README.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).

## Capabilities

### New Capabilities

- `custom-provider-price-overrides`: host prices drive modelselect cost
  estimates for custom providers.

### Modified Capabilities

- `service-tier-cost-estimates`: custom provider prices take precedence over
  local estimates.
- `quota-provider-configured-state`: configured custom providers keep their
  price metadata.

## Impact

- `openchamber-modelselect/service/src/view.js`, `service/src/main.js`.
- `openchamber-modelselect/README.md`, tests under
  `openchamber-modelselect/test/`.

## Out of Scope

- Changing the model catalog or maintenance price fetch.
- Adding price editing UI.
- Changing quota calculations.
