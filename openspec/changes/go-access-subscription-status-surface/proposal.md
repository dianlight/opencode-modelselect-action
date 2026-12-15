# Proposal

## Why

OpenCode 2.4.6 exposes OpenCode Go subscription refusals (paused, lapsed,
ended) as `provider.go-access`. The companion proposal
`go-access-subscription-failover-classification` covers how failover classifies
them; the extension status and quota surfaces still have no readable state for
"subscription access blocked", so the user sees the same presentation as an
auth failure or quota exhaustion even though neither latch was written.

## What Changes

- Surface the go-access subscription state in the Work Status view and quota
  rows, distinct from auth failure and from free-quota exhaustion.
- Name the go-access outcome in the failover exclusion reason shown for the
  session, without storing subscription or response-body details in status.
- Keep the retry and failover decision owned by
  `go-access-subscription-failover-classification`; this change changes only
  presentation of the recorded outcome.
- Write no free-quota or credential latch from this surface; it reads the
  classification recorded by the plugin.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.10.1` (no canary-only surface required).
- Stable: OpenChamber `>=2.10.1` (bundles OpenCode `2.5.1`, carrying 2.4.6).
- Minimum OpenCode: `>=2.4.6`.

## Capabilities

### New Capabilities

- `go-access-subscription-status-surface`: how a recorded go-access outcome
  reads in the status view, quota rows and exclusion reason.

### Modified Capabilities

- `status-section-row-budget`: the go-access state fits the existing row
  budget without displacing rows.

## Impact

- `openchamber-modelselect/service/src/view.js`,
  `openchamber-modelselect/service/src/quota.js`, plugin status recording,
  tests and README.
- Depends on `go-access-subscription-failover-classification`.

## Out of Scope

- The failover classification itself (companion proposal).
- Billing or subscription changes.
- New status rows beyond the existing budget.
