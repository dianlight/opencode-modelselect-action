# Deprecated: modelselect-waits

This spec is **archived but NOT marked as outdated**.

## Reason for archival

This spec is superseded by `modelselect-chain-failover-optimization-canary`, which handles wait state more comprehensively across failover chains. However, the superseding specification is **only implementable in the canary channel** (OpenChamber SDK `2.12.1-canary.20261225.71`), so per the naming convention, the original `modelselect-waits` spec should NOT be marked as outdated.

## Superseding spec

- `modelselect-chain-failover-optimization-canary` - provides improved failover scoring, rate-limit detection, and quota latch management across the model select chain

## Status

- **Archived**: Yes (moved to `openspec/changes/archive/modelselect-waits/`)
- **Marked outdated**: No (because the superseding spec is canary-only)
- **Recommendation**: Keep reference for historical context; new implementations should use `modelselect-chain-failover-optimization-canary` when canary SDK is available