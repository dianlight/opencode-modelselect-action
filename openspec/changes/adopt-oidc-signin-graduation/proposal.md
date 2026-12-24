# Proposal

## Why

OpenCode 2.6.7 graduates OpenID Connect sign-in status in `/connect` and
Desktop out of `experimental.identity_status`. The modelselect plugin uses OIDC
for auth (GitHub Actions OIDC service auth). Removing the experimental gating
simplifies the auth flow and removes a configuration surface that is no longer
needed.

## What Changes

- Remove `experimental.identity_status` gating from OIDC sign-in flow.
- Use the now-stable OIDC status surface directly.
- Update configuration documentation.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `auth-flow`: OIDC sign-in uses stable status surface.

## Impact

- `plugin/src/`, `core/`, tests, docs.

## Out of Scope

- Changing OIDC auth providers or adding new sign-in methods.
