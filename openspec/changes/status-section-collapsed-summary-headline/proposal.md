# Proposal

## Why

OpenChamber 2.10.0 (stable, 2026-12-11) lets a Work Status source return a
`summary` that stays visible in a collapsed section. The modelselect status
section returns rows only, so collapsing the section hides the current pick
and quota headline the user checks most.

## What Changes

- Return a one-line `summary` from the status view answer carrying the current
  pick (task, tier, model) and, when present, the top quota state.
- Keep the summary within the host row budget guidance and schema limits;
  no new rows are added.
- Keep the full row payload unchanged for the expanded section.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (Work Status `summary` shipped).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.

## Capabilities

### New Capabilities

- `status-section-collapsed-summary`: the collapsed Work Status section keeps
  the modelselect headline reading visible.

### Modified Capabilities

- `status-section-row-budget`: summary text fits the existing budget contract
  without displacing rows.

## Impact

- `openchamber-modelselect/service/src/view.js`, service tests, README.
- Extends `status-section-polish` and `status-section-host-parity`; does not
  supersede them.

## Out of Scope

- Changing which rows exist in the expanded section.
- Changing quota data sources or pick computation.
