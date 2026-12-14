# Proposal

## Why

OpenCode 2.4.1 stops a shared event subscription immediately on abort. The plugin keeps status-push and quota subscription fallback timers and retry TTLs that can continue after an abort.

## Status: Superseded (2026-12-14)

Closed without implementation after auditing the shipped code against the
premise above:

- `plugin/src/shared/usage.js` has no event subscription or retry loop: usage
  refresh is pull-based, invoked fire-and-forget from the turn hook in
  `plugin/src/v2.js`, throttled by the snapshot `fetchedAt`, and its only
  timer (the fetch timeout) is cleared in a `finally`.
- The completed `plugin-lifecycle-cleanup` change already covers abort-style
  cleanup in `plugin/src/v2.js`: `cleanup()` sets `disposed` (re-checked
  after awaits), `releaseAllVirtualDispatch()` clears dispatch poll timers
  and resolves waiters `false`, and `disposeRegistration()` disposes session
  hooks and transform registrations.
- The extension service (`openchamber-modelselect/service/src/main.js`) is
  host-driven — the host polls `GET /status` and drives `/schedule`
  refreshes, and session events arrive as host POSTs — so there is no
  plugin-owned status-push/quota subscription or fallback timer to remove.
  Its only timer is the unref'd SIGTERM exit fallback.

No code, sim, or documentation changes follow from this change; the delta
spec under `specs/` is not promoted to main specs.

## What Changes

- Remove subscription retry timers that outlive an aborted event stream.
- Use the host's immediate abort signal for status and quota subscriptions.
- Keep reconnection for genuinely dropped connections.

## Out of Scope

- Changing quota computation.
- Changing how status is rendered.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.1-canary.20261126.32`.
- Stable: OpenChamber `>=2.8.1`.

## Capabilities

### New Capabilities

- `aborted-subscription-cleanup`: defines immediate cleanup when a shared event subscription is aborted.

### Modified Capabilities

(none)

## Impact

- `plugin/src/shared/usage.js`
- `plugin/src/v2.js`
- `openchamber-modelselect/service/src/main.js`
