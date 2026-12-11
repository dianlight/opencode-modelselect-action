# Proposal

## Why

Live failover logs show paid-limit, unavailable and invalid-request exclusions
followed by a fallback model, but the user-facing pick only says which model was
used. The excluded candidates and the number of untried models are lost, so a
degraded pick looks like a normal one.

## What Changes

- Add a structured failover summary to session status: excluded refs with
  reasons, merged reasons such as `paid-limit + unavailable`, the used model,
  and the not-tried count.
- Surface the summary in the session action and Work Status tooltip without
  adding rows beyond the existing budget.
- Deduplicate repeated attempts by canonical ref within one failover episode.
- Update `docs/routing-flow.md` for the reported failover evidence.

## Minimum OpenChamber SDK version

- Canary: `none (no new host surface)`.
- Stable: OpenChamber `>=2.8.1`.

## Capabilities

### New Capabilities

- `failover-exclusion-visibility`: observable failover evidence in status and
  pick views.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js`, `plugin/src/proxy.js`, `core/failover.js`,
  `openchamber-modelselect/service/src/view.js`, vendored core copies, tests.
- `docs/routing-flow.md`.

## Out of Scope

- Changing ranking, attempt order or failover policy.
- Adding new Work Status rows.
- Changing host UI.
