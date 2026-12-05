# Proposal

## Why

OpenCode v2.4.5 makes experimental push callbacks accept any `https` relay and
removes `experimental.push.relays` and `OPENCODE_EXPERIMENTAL_PUSH_RELAYS`. The
modelselect service currently assumes a fixed relay list when it pushes a
routing or quota update to a remote client. With the host API generalized, that
assumption is a workaround that will stop matching the host contract.

## What Changes

- Declare the OpenCode floor `>=2.4.5`; the OpenChamber SDK floors are unknown
  because no canary or stable build observed yet carries OpenCode 2.4.5.
- Accept the callback's `https` relay as the destination instead of matching a
  configured allowlist.
- Remove the `experimental.push.relays` configuration and environment variable
  from the service and from the documented setup.
- Keep rejecting non-`https` relays and keep the existing payload shape and
  status-section schema unchanged.
- Preserve the 2 s poll fallback for hosts below the floor.

## Minimum OpenChamber SDK version

- Canary: unknown (no canary build observed carrying OpenCode 2.4.5).
- Stable: unknown (no stable release observed carrying OpenCode 2.4.5).
- Minimum OpenCode: `>=2.4.5`, bundled or external.

## Capabilities

### New Capabilities

- `status-push-https-relay`: status push destinations come from the callback.

### Modified Capabilities

- `status-push-via-service-host`: relay allowlist is removed.

## Impact

- `openchamber-modelselect/service/src/main.js`, extension README.
- Tests under `openchamber-modelselect/test/`.

## Out of Scope

- Payload or view schema changes.
- Host push transport implementation.
- UI changes.
