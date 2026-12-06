# Design

## Context

OpenChamber `2.8.3-canary.20261204.47` adds `contributes.providerAccounts` and the service calls `providerAccounts.list()` and `providerAccounts.activate({ providerId, accountId, expectedActiveAccountId? })`. The host projects OpenCode credentials down to an account `id`, `label`, `plan`, and `active` flag; no secret reaches the extension. `activate` returns `{ status: 'activated' | 'stale', provider }`. Host limit failover uses the same write queue as extension switches, so the conditional guard is what keeps two writers from flipping the same provider back and forth. Stable OpenChamber `2.9.0` and newer carry this capability. See
`docs/routing-flow.md` for the current routing and failover ownership.

## Goals / Non-Goals

**Goals:**

- Show which account is active for each quota provider modelselect already reports.
- Let a quota-limited turn switch the active account, guarded against concurrent host failover.
- Run the free-to-paid tier transition through the same account decision, not a second writer.
- Report the outcome in status and in the failover chain without persisting it as a model pick.

**Non-Goals:**

- Linking or editing accounts, billing, and enterprise permission policy.
- Changing model ranking, quota computation, or the plugin's core failure classification.

## Decisions

- The capability is declared explicitly and approved by the user; hosts below the SDK floor keep the current quota rows and never call the new methods.
- The service refreshes the account list on its existing `quota-probe` schedule and caches only projected fields.
- Every activation sends the `id` observed at the last read as `expectedActiveAccountId`. `stale` means the host's limit failover moved first: refresh and leave the turn to normal failover, with no retry loop.
- Free-to-paid escalation reads the account state once, then either activates under that snapshot or fails over. The plugin's failover report gets `account-switch` / `account-switch-stale` outcomes alongside its existing classifications.
- Nothing writes to OpenCode directly, so the remaining race (an external bridge activating between read and write) is surfaced as `stale` rather than hidden.

## Risks

- The host's conditional activation is best-effort: adapters outside the shared queue can still win. Report it, never treat it as a routing failure that blocks the turn.
- Multiple accounts of the same provider may have different plans; `plan` is display metadata, not a routing signal until model rules say otherwise.
