# Proposal

## Why

OpenCode 2.6.4 adds weak ETag headers and conditional 304 revalidation for
JSON catalog endpoints. The existing `adopt-catalog-etag-revalidation` change
can be finalized now that the feature is available in stable.

## What Changes

- Finalize ETag revalidation adoption against the stable endpoint contract.
- Remove any polling or cache-busting workarounds superseded by ETag.
- Update catalog refresh logic to use conditional requests.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `catalog-etag-revalidation`: stable endpoint support.

## Impact

- `plugin/src/`, `core/`, `openchamber-modelselect/`, tests.

## Out of Scope

- Changing catalog data models.
