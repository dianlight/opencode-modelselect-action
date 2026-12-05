# Proposal

## Why

OpenCode v2.4.5 keeps thinking across turns on Anthropic-compatible endpoints
that stream it without a signature (GLM, DeepSeek and others), retries once
without it when an endpoint rejects it, and exposes `compatibility.requireSignature`
to force either behavior. Modelselect rewrites bodies during failover and
re-resolves candidates on a landed fail-soft turn, so a reasoning payload that
was valid for the first candidate can be rejected by the next one. The plugin
needs an explicit contract for carrying or dropping that payload when it moves
a routed turn.

## What Changes

- Declare the OpenCode floor `>=2.4.5` for bundled and external servers; the
  OpenChamber SDK floors are unknown because no canary or stable build observed
  yet carries OpenCode 2.4.5.
- Carry signature-less thinking across a failover step when the replacement
  candidate accepts it, and strip it on the OpenCode-style retry when the
  candidate rejects it.
- Honor `compatibility.requireSignature` as the host's authoritative switch;
  never override it from routing metadata.
- Keep the cacheable developer-message prefix byte-stable across the retry,
  matching `proxy-hardening`.
- Record the applied reasoning mode in session status and `docs/routing-flow.md`.

## Minimum OpenChamber SDK version

- Canary: unknown (no canary build observed carrying OpenCode 2.4.5).
- Stable: unknown (no stable release observed carrying OpenCode 2.4.5).
- Minimum OpenCode: `>=2.4.5`, bundled or external.

## Capabilities

### New Capabilities

- `failover-reasoning-compat`: reasoning payload compatibility across a failover
  candidate change.

### Modified Capabilities

- `fluid-virtual-failover`: failover decision table gains a reasoning step.
- `proxy-hardening`: cache prefix integrity covers the reasoning retry.

## Impact

- `plugin/src/proxy.js`, `plugin/src/v2.js`, `docs/routing-flow.md`.
- Sim scenarios under `sim/scenarios/plugin/`.

## Out of Scope

- Changing model ranking or task config.
- Host-side signature policy.
- UI changes.
