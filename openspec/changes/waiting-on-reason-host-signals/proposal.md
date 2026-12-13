# Proposal

## Why

OpenChamber 2.9.2 canary reports what a waiting session waits on in
`session.status` and `session.send`, and agent tools accept `target` and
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

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Stable: none yet — OpenChamber 2.9.1 does not carry `waitingOn`.

## Capabilities

### New Capabilities

- `waiting-on-reason-host-signals-canary`: host-authoritative waiting reasons for
  status and wait summaries. Canary-only until the host surface is stable.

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
