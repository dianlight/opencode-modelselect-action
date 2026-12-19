# Proposal

## Why

OpenChamber 2.10.0 adds `openPopover` (a card outside the extension frame,
anchored to an element) and `mountPopoverAnchor` from `@openchamber/sdk/ui`
(hover and keyboard). The modelselect panel and status view currently inline
every detail, which crowds the small frame and hides secondary information.

## What Changes

- Use `openPopover` for secondary detail (quota breakdown, failover reason) in
  the panel and status section.
- Use `mountPopoverAnchor` for hover/keyboard access to popovers.
- Keep the main rows unchanged and within row budgets.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.0`.
- Stable: `@openchamber/sdk` `>=2.10.0`.

## Capabilities

### New Capabilities

- `modelselect-popovers`: secondary detail shown in anchored popovers.

## Impact

- `openchamber-modelselect/panel/src/`, `service/src/`, tests.

## Out of Scope

- Replacing the status section rows with popovers.
- Changing routing.
