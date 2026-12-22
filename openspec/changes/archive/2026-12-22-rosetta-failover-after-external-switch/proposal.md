# Proposal

## Why

A session anchored on `modelselect/auto-rosetta` can be moved to a concrete model
by something outside modelselect - observed with OpenChamber's configured
`fallbackModel` (`console-openrouter/openrouter/free`) after the first chain
candidates failed. The rosetta auto-origin stays active, so the retry hook keeps
taking the rosetta branch: it re-resolves the chain, reports
`using opencode-go/beam-contributor`, and asks the host to retry, but by design
never calls `switchModel`. The host retries the concrete fallback model instead,
which was rate-limited (OpenRouter free daily cap: 5 attempts, 66 failover lines,
a status that displayed a model that never ran).

## What Changes

- Detect anchor divergence before a failover retry: an active rosetta
  auto-origin plus a host session model that is concrete and was not landed by
  modelselect (auto-origin records no matching `concrete`).
- Reconcile instead of looping: restore `modelselect/auto-rosetta` on the
  session first; if the restore fails, persist the resolved next chain candidate
  as the session model with auto fail-soft provenance (`concrete` +
  `pendingReturn`) and stop the virtual retry loop.
- Only report `using <ref>` and request a retry when the anchor was restored or
  the concrete switch landed; otherwise surface the failure.
- Keep ordinary rosetta failover unchanged: a session that still owns its anchor
  stays virtual and is never switched to a concrete model.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `fluid-virtual-failover`: reconcile a host-side concrete model switch before a
  rosetta failover retry, instead of retrying an unreconciled session.

## Impact

- `plugin/src/v2.js` (`forceFailoverRetry`, retry hook, prompt-boundary restore).
- `docs/routing-flow.md`, `plugin/test/`, `sim/scenarios/plugin/`.

## Out of Scope

- Changing OpenChamber's fallback-model feature or its settings.
- Changing chain ranking, rosetta translation, or normal failover ordering.
- Clearing a rosetta origin when the user deliberately takes over the session.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1`.
- Stable: `@openchamber/sdk` `>=2.11.1`.
