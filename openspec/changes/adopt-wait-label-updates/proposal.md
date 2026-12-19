# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets extensions update the label
of a pending wait from a check that did not fire, without waking the agent. The
planned `modelselect-quota-wait` change exposes quota-reset and routing-sync
waits, but its non-fired checks carry no live state: an agent waiting for a free
tier latch or a routing sync sees a stale label until the wait fires.

## What Changes

- On a non-fired wait check, return an updated label with the remaining reset
  countdown, the sync state, or the last known quota reason.
- Keep the fired response unchanged; omitting the label on a supported host
  keeps the current label.
- Guard the label field so hosts below this canary floor ignore it and continue
  to treat the check as a plain `fired: false`.
- Cover quota-reset and routing-sync waits with tests and a sim scenario that
  asserts no wake is caused by a label-only update.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove
  the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

- `wait-label-updates`: a non-fired extension wait check can refresh its
  pending label without waking the agent.

### Modified Capabilities

- `modelselect-waits`: quota-reset and routing-sync wait checks report live
  state through the updated label.

## Impact

- `openchamber-modelselect/service/src/main.js` (wait check responses),
  manifest wait declarations, service tests, sim wait scenarios.

## Out of Scope

- Waking the agent from a label update.
- Changing when waits fire or which waits exist.
- Changing routing or quota computation.
- Host wait UI.

@31@