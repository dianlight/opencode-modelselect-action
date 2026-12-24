# Proposal

## Why

OpenCode 2.6.0 ships company sign-in (`identities`) by default alongside
automatic model discovery for custom providers. The modelselect extension
could leverage company sign-in for multi-tenant model routing and quota
tracking per identity.

## What Changes

- Add identity-aware routing in the extension status and config surfaces.
- Support per-identity model and quota display.
- Update auth flow to handle company sign-in.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### New Capabilities

- `identity-aware-routing`: per-identity model and quota surfaces.

## Impact

- `openchamber-modelselect/`, `plugin/src/`, tests.

## Out of Scope

- Changing authentication providers or sign-in flows beyond identity awareness.
