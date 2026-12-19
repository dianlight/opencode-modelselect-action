# Proposal

## Why

OpenCode 2.6.0 adds optional `notice` support to OAuth authorization results.
The modelselect extension configures OpenCode plugin options including API keys,
but cannot surface an authorization notice to the user during OAuth flows.

## What Changes

- Support `notice` in OAuth authorization results surfaced by the extension's
  OpenCode plugin configuration flow.
- Display the notice in the panel.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `oauth-authorization-notice`: OAuth flows can show a notice.

## Impact

- `openchamber-modelselect/panel/src/`, `service/src/`, tests.

## Out of Scope

- Implementing new OAuth providers.
