# Proposal

## Why

OpenChamber Canary v2.11.3 surfaces release notes, update channels, and
download progress through new APIs (`/api/openchamber/update-check`,
`/api/openchamber/release-notes`). The modelselect extension's status section
does not yet consume these signals, so users on canary builds cannot see
update availability or release notes alongside model routing status.

## What Changes

- Extend the status section to display OpenChamber update availability and
  the installed release's notes when running on a canary build.
- Add a model-routing status line showing the active virtual anchor and the
  resolved concrete model.
- Keep all additions host-rendered through the `contributes.statusSection`
  surface so no status iframe bundle is required.

## Out of Scope

- Implementing the OpenChamber update or release-notes APIs themselves.
- Changing the extension's file I/O ownership.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.3-canary.20261223.68`.
- Stable: OpenChamber `>=2.11.2`.

## Capabilities

### New Capabilities

- `extension-status-section-optimization`: defines status-section content for
  canary update and model routing information.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/` status aggregation.
- `openchamber-modelselect/panel/src/` status rendering.
