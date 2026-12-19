# Proposal

## Why

OpenCode 2.6.4 adds weak ETag headers and conditional 304 revalidation for
JSON catalog GET/HEAD responses including `/api/model`, `/api/provider`,
`/api/agent`, `/api/skill`, `/api/project`, and `/api/location`. The
modelselect plugin and extension refresh catalogs eagerly, wasting bandwidth
and causing unnecessary reloads.

## What Changes

- Use ETag/If-None-Match when refreshing catalogs in the plugin and extension
  service, skipping body re-download on 304.
- Keep the existing refresh schedule but make it conditional.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `host-model-catalog-load`: catalog refresh becomes conditional.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, tests.

## Out of Scope

- Changing refresh intervals.
