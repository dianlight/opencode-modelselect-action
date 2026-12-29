# Proposal

## Why

OpenChamber canary `2.12.2-canary.20261227.73` makes an extension install, update or rebuild reach every window and device without a reload. Modelselect's service, panel and background bundles may still assume a reload, leaving stale UI or a stale service after an update.

## What Changes

- Rely on the host's hot-reload signal for service, panel and background bundles.
- Keep a reload fallback for older hosts.
- Add tests that an updated bundle is picked up without a window reload.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.12.2-canary.20261227.73`.

## Capabilities

### New Capabilities

- `extension-hot-reload`: modelselect's bundles react to host-driven updates without a reload.

### Modified Capabilities

- `modelselect-extension-lifecycle`: update and rebuild follow the host signal.

## Impact

- `openchamber-modelselect/service/`, `panel/` and `background/` entry points.
- Manifest and service tests.

## Out of Scope

- Implementing the host reload mechanism.
- Changing extension installation.
