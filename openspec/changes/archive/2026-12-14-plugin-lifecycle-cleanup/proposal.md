# Proposal: plugin lifecycle cleanup (review P7+P8)

## Why

`plugin/src/v2.js` carries module-global failover state, unbounded
session-keyed maps, an unconsumed retry-arm TTL, no enforced failover
attempt cap, a cleanup that leaves patched/disposed registrations behind,
a virtual-dispatch mutex whose waiters can steal out of turn, a catalog
loaded once at setup, and a silent fail-open path in `http.request`
stamping that can leave `body.model` as a virtual id to be misrouted as a
stateless small-model call.

## What Changes

- Move `triedRefs` and its helpers into the `setup` closure (per-instance).
- Evict all session-keyed state on session deleted/error events and clear
  everything in `cleanup`.
- Consume `FREE_RETRY_TTL_MS` in the retry hook: stale arms are dropped,
  not consumed. Enforce a named `MAX_FAILOVER_ATTEMPTS` cap per episode;
  on cap, report degraded exhaustion (`attempted`/`remaining`) and do not
  select a fallback or walk further.
- `cleanup` restores the monkey-patched `switchModel` (original captured
  at patch time), disposes session-hook and transform registrations, and
  sets a `disposed` flag checked after awaits (including woken mutex
  waiters) so a dead instance never syncs again.
- Delete dead code: the invented `tool.call` stub (no `ctx.toolRegistry`
  references), the read-only `applied` map, and an unreachable duplicate
  `catalog-miss` branch.
- Fail closed in `http.request` when header/body stamping fails in a way
  that would leave a virtual `body.model` without routing headers:
  explicit local error instead of silent misroute. Document the choice.
  Align `rosettaPickUsable`'s catch with its fail-open comment.
- Fix the virtual-dispatch mutex: only the queue head may take, and
  `take` verifies holder/generation so the 15s steal cannot overwrite a
  live holder or race the release handoff. Keep 250ms polling.
- Reload catalog/registry/catalog-index when their TTL expires instead
  of the stale setup-time closure.
- Cross-contract (v2 side only): `getToken(providerID)` resolves
  per-provider tokens, and `currentAvailability` threads a
  `token`/`providerID` through to `liveAvailability` when it accepts one.

## Cap value note

The archived `routing-flow-fluid-failover` proposal names the incumbent
`MAX_FAILOVER_ATTEMPTS=12` as a problem ("can also stop before every
eligible candidate is tried"); its design keeps a safety cap with
degraded-exhaustion reporting, and the shipped sims codify exhaustive
eligible-chain traversal before terminal. The default here is therefore
a safety bound (`32`, exported and option-overridable) that preserves
exhaustive traversal of realistic chains while still stopping an
unbounded walk, with the archived degraded-report semantics on cap.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: OpenChamber `>=2.8.2`.

This change adds no OpenChamber SDK surface (plugin `v2.js` lifecycle only);
the minimum is the contemporaneous baseline also used by `proxy-hardening`.

## Out of Scope

- `plugin/src/proxy.js` and `plugin/src/shared/**` (parallel agents).
- Changing model ranking, scoring, or task-type semantics.
