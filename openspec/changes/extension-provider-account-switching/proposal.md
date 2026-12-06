# Proposal

## Why

Modelselect shows Zen/Go quota and chooses between free and paid tiers, but a provider can hold more than one stored account. When the active account runs out, the plugin latches free quota, classifies the paid limit, and fails over; it cannot move the provider to another account, so the turn either lands on a different provider or stops. Canary `2.8.3` adds `contributes.providerAccounts` with `providerAccounts.list` and `providerAccounts.activate`, one write queue shared with the host's limit failover, and an `expectedActiveAccountId` guard that refuses a stale switch. Without it an extension has to find the OpenChamber server address and call the UI API itself.

## What Changes

- Declare `contributes.providerAccounts` in the extension manifest and raise the `engines.openchamber` floor to the stable build that ships it.
- List each connected provider's accounts (`id`, `label`, `plan`, `active`) in the service and show the active account beside its quota row, without reading keys or tokens.
- On a quota or rate-limit transition, activate the next account only when `expectedActiveAccountId` still matches; a `stale` result means the host already moved the account, so the service re-reads and does not retry.
- Fold the failover queue's free-to-paid transition into the same path: when a free candidate exhausts and the task escalates to its paid variant, the account decision and the tier transition go through one write queue, and a refused or stale switch leaves normal failover in charge.
- Record an account switch, and a declined one with its reason, in the existing status and failover report; never persist an account as a model pick.

## Out of Scope

- Account linking, OAuth login, and credential editing.
- Per-account quota arithmetic or billing.
- Changing model ranking, tiers, or `data/model-config.json`.
- Enterprise policy for the new capability.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.3-canary.20261204.47`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05, carries the capability
  from canary `2.8.3-canary.20261204.47`).

## Capabilities

### New Capabilities

- `provider-account-switching`: defines listing and conditional activation of a provider's stored accounts, and how the free-to-paid transition uses them.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/package.json`
- `openchamber-modelselect/service/src/main.js`
- `openchamber-modelselect/service/src/view.js`
- `plugin/src/shared/core/failover.js`
- `plugin/src/shared/usage.js`
- `docs/routing-flow.md`
