# Proposal

## Why

OpenCode 2.4.6 classifies OpenCode Go 403 subscription refusals (paused,
lapsed, ended) as `provider.go-access` instead of credential errors, so ACP
clients restore the prompt instead of asking the user to log in again. The
modelselect failover classification still treats these as generic provider
auth failures, which can latch free quota and retry into the wrong tier.

## What Changes

- Classify an explicit `provider.go-access` result as a subscription/access
  outcome in the failover decision table, distinct from `provider.auth`.
- Do not latch free-quota or credential state on a go-access refusal; surface
  the subscription state in the pick/failover report instead.
- Gate by serving-server capability: below OpenCode 2.4.6 keep the existing
  classification fallback.
- Update `docs/routing-flow.md` for the new classification branch.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode 2.5.1, carrying 2.4.6).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.4.6`.

## Capabilities

### New Capabilities

- `go-access-subscription-classification`: Go subscription refusals classify
  as access outcomes, not credential failures.

### Modified Capabilities

- `fluid-virtual-failover`: the unified failover decision table gains a
  go-access input.

## Impact

- `core/failover.js`, `core/free-quota.js`, `plugin/src/v2.js`,
  `plugin/src/proxy.js`, vendored core copies, sim scenarios.
- Complements `quota-go-subscription-gating` (visibility) and
  `structured-refusal-classification` (explicit refusals).

## Out of Scope

- Billing or subscription changes.
- Changing quota latch windows or fallback ranking.
