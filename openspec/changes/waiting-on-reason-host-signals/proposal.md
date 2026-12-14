# Proposal

## Why

OpenChamber `2.10.0` (stable, 2026-12-11) reports what a waiting session waits
on in `session.status` and `session.send`, and agent tools accept `target` and
`waitingOn`. Modelselect still infers waiting reasons from form and permission
events, including the agent-page workaround, so waits can report the wrong
cause.

## What Changes

- Consume host-reported `waitingOn` as the authoritative waiting reason in
  status views and wait summaries.
- Keep the local latch, sync and event-derived answers as fail-soft fallbacks
  for hosts below the floor.
- Preserve the existing wait wire contract and row budget.
- Update `docs/routing-flow.md` for the waiting-reason source.
- Absorb `agent-process-lifecycle` (superseded 2026-12-14): a subagent that
  is starting reports as pending (never failed) and an idle-stopped subagent
  resolves the parent's wait as finished, both via the host `waitingOn`
  reason rather than a separate process-state contract.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (`waitingOn` shipped in `session.status` and
  `session.send`).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.

## Capabilities

### New Capabilities

- `waiting-on-reason-host-signals`: host-authoritative waiting reasons for
  status and wait summaries.

### Modified Capabilities

- `modelselect-waits`: wait answers prefer the host reason when present.

## Impact

- `openchamber-modelselect/service/src/main.js`, status views, tests and sim
  scenarios.
- `docs/routing-flow.md`.

## Out of Scope

- Changing host permission or page UI.
- Changing the `contributes.waits` manifest contract.
- Marking stable waiting specs outdated; this change extends them only.
