# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets machine panels show toasts, open links, copy text and receive updates. The modelselect status panel cannot acknowledge actions or copy diagnostics on a machine-linked window.

## What Changes

- Expose toast, open-link and copy-text actions from machine panels when the host provides them.
- Subscribe to panel updates so machine-side state refreshes without a full reload.
- Guard all new actions and keep existing no-op behavior on older hosts.
- Add tests for each action and the unavailable-capability path.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-machine-panel-actions`: machine panels can toast, open links, copy text and receive updates.

### Modified Capabilities

- `status-section-polish`: status actions can use host panel utilities.

## Impact

`openchamber-modelselect/panel/src/`, guest panel bridge, panel tests.

## Out of Scope

- Adding new permissions.
- Changing link-origin policy.
- Host panel UI.
