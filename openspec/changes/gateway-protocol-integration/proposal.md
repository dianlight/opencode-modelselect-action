# Proposal: gateway-protocol-integration

## Why

The `endpoint-protocol` specification metadata (added in OpenCode v2.11.2) provides protocol field information alongside `endpoints` in `data/model-config.json`, but modelselect routing does not currently leverage this metadata for routing decisions. Console partner models with `protocol: chat` and `endpoint: custom` should be correctly classified for Rosetta translation and proxy passthrough, but the integration with modelselect's virtual anchor routing is missing.

## What Changes

- Integrate `endpoint-protocol` metadata with modelselect routing to properly handle Console partner models through the proxy
- Ensure correct Rosetta translation and passthrough for custom inference routes
- Add protocol compatibility gates in the routing chain
- Update virtual anchor selection to check model `protocol` before selecting the routing path

## Minimum OpenCode SDK

`>=2.11.2` (stable compatible since `endpoint-protocol` spec exists)

**Note**: This spec does NOT have a `*-canary*` postfix because it is implementable in stable OpenCode, as the underlying `endpoint-protocol` metadata infrastructure already exists.

## Capabilities

### New Capabilities

- `gateway-protocol-integration`: integrates `endpoint-protocol` metadata with modelselect routing for Console partner model classification
- `protocol-aware routing`: checks model `protocol` before selecting routing path, excluding incompatible protocols
- `rosetta-eligibility-v2`: uses `protocolFor(...) ?? endpoint` for Rosetta eligibility determination

### Modified Capabilities

- Virtual anchor selection: includes protocol compatibility check before chain walk
- Proxy custom endpoint handling: applies Rosetta translation when protocol is translatable, forwards unchanged (passthrough) when no translatable protocol is declared

## Impact

- `data/model-config.json` - protocol field population by maintenance script (already done for stable)
- `plugin/src/v2.js` routing and Rosetta translation decisions
- `plugin/src/proxy.js` custom endpoint protocol handling and passthrough gate
- `openchamber-modelselect/service/src/` protocol resolution and Rosetta eligibility
- `core/` protocolFor function and catalog enrichment (already stable since v2.11.2)