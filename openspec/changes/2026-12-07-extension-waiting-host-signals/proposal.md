# Proposal

## Why

OpenChamber canary `2.8.3-canary.20261204.47` ships the new extension capability
`[extensions] report sessions waiting on a host form or permission` (pr=7730),
which graduated into OpenChamber stable `2.9.0` (released 2026-12-05). The host can
now report, to extensions, which sessions are waiting on a host form or permission.

The modelselect waiting / wake flows currently answer waits from the service's own
request-body plus live latch reads and from quota-provider polling. With the host
capability in place, waiting signals can be consumed authoritatively instead of
being re-derived.

## What Changes

- Adopt host-reported waiting signals in the extension status sources and wake
  triggers.
- Keep the service-side wait answers (`modelselect-waits`) and the fail-soft poll
  fallback for hosts below the floor.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).
- Minimum OpenCode: `>=2.4.5`.

## Capabilities

### New Capabilities

- `extension-waiting-host-signals`: the host reports sessions waiting on forms or
  permissions to extensions.

### Modified Capabilities

- `routing-instruction-budget`: Work Status shows host-reported waiting and
  failover visibility without extension-invented wake reasons.

## Impact

- `openchamber-modelselect/service/src/` waiting / status sources.
- `plugin/src/` wake and failover paths.
- Tests under `openchamber-modelselect/test/` and sim scenarios under
  `sim/scenarios/service/`.

## Out of Scope

- Changing the host permission UI.
- UI changes.
