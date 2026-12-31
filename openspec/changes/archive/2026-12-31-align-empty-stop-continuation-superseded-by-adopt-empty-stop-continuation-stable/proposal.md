# Proposal

## Why

OpenCode 2.6.5, bundled by OpenChamber 2.11.1, continues a turn after an empty
stop response instead of ending the session. Our failover bookkeeping predates
that behavior: a terminal stop with no content can read as a failed candidate,
so modelselect may exclude a model or advance the chain for a turn the host
would simply continue.

## What Changes

- Treat a terminal stop with empty content as a non-failure in candidate
  classification: no exclusion, no chain advance, no failed-ref record.
- Keep real failures failing over as today: a stream without a terminal event,
  provider error envelopes, and content-policy refusals.
- Document the distinction in `docs/routing-flow.md` and add a sim scenario
  with a replayed empty-stop response.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `fluid-virtual-failover`: an empty terminal stop does not count as a
  candidate failure.

## Impact

- `plugin/src/shared/core/free-quota.js` (failure classification),
  `plugin/src/proxy.js` (terminal detection), `sim/scenarios/`,
  `docs/routing-flow.md`.

## Out of Scope

- Changing truncated-stream handling in the proxy.
- Reimplementing the host's continuation logic.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1`.
- Stable: `@openchamber/sdk` `>=2.11.1`.
