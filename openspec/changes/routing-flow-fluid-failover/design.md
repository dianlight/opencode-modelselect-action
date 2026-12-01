# Design

## Context

`plugin/src/v2.js` owns virtual-anchor routing. Sessions stay on
`modelselect/auto-*` while `http.request` stamps real picks and the local proxy
forwards to Zen/Go. Failures are handled by `http.response` (quota classification),
`retry` (catalog miss, protocol mismatch, generic error failover), and
`routeVirtualRequest` (inventory guard). Protocol fail-soft (`+protocol-failsoft`)
can `switchModel` to a real ref for immediate rescue and records auto-origin with
`pendingReturn`; current restore is failure-driven on later turns.

Observed evidence from user logs:

```text
[modelselect] chain failover — excluded 1: opencode/flint-40b-free (rate-limited); using opencode-go/beam-free
[modelselect] chain failover — excluded 2: opencode/flint-40b-free (rate-limited), console-openrouter/openrouter/free (paid-limit); using opencode/big-pickle
[modelselect] chain failover — excluded 3: opencode/flint-40b-free (rate-limited), console-openrouter/openrouter/free (paid-limit), opencode/big-pickle (paid-limit); using opencode-go/beam-free
[modelselect] chain failover — excluded 3: opencode/flint-40b-free (rate-limited), console-openrouter/openrouter/free (paid-limit), opencode/big-pickle (paid-limit); using opencode/beam-free
```

The final two lines show same-model variant movement (`beam-free` Go vs Zen) with
identical excluded refs. This may be valid after availability/protocol refresh,
but it needs explicit policy and status evidence.

## Goals / Non-Goals

**Goals:**

- Fluid virtual-anchor routing: recover from quota/rate/protocol/catalog failures
  without stranding sessions.
- Restore anchor after a successful landed fail-soft turn at prompt boundary.
- One failover decision table for all hook/proxy paths.
- Free variant re-ranking on quota/availability refresh; no session variant stickiness.
- Status/reporting reflects every resolved pick change.

**Non-Goals:**

- Changing scoring/ranking semantics in model config.
- New SDK/API surfaces.
- Non-routing UI redesign.

## Decisions

### 1. Anchor restore on successful fail-soft

Add a prompt-boundary check for auto-origin records that are landed/soft-landed.
If the previous concrete landed turn completed successfully (no pending failure
recorded by response/retry hooks for that concrete ref), restore the original
virtual anchor before resolving the new turn. Keep existing failure-driven
restore for the case where the landed model fails.

Loop breakers: existing `MAX_FAILOVER_ATTEMPTS`, `PROTOCOL_RETRY_TTL_MS`,
`FREE_RETRY_TTL_MS`, per-ref catalog-miss arms, and auto-origin clearing on user
model takeover.

Alternative considered: restore only on failure. Rejected because it preserves the
immediate rescue but leaves anchor semantics degraded after a healthy turn.

### 2. Unified failover decision table

Create a pure shared/core helper, e.g. `core/failover.js`, returning:

```js
{
  kind,          // rate-limit | free-exhausted | paid-limit | catalog-miss | protocol-mismatch | auth | transport | unknown
  latch,         // { kind, ttlMs, perModel } | null
  retry,         // boolean
  refreshAvailability, // boolean
  reResolve,     // boolean
  report,        // { level, cause } | null
  terminal,      // boolean
}
```

Hooks perform effects; they do not own classification drift. Proxy stateless
classifier remains compatible but delegates where possible.

Alternative considered: keep hook-local classification. Rejected due to drift
(catalog-miss/protocol special cases already duplicated).

### 3. Variant re-ranking policy

When quotas/availability refresh, resolver may pick any eligible provider variant
for the same canonical model. No session-sticky variant preference. Status records
selected variant and exclusion reasons so movement is auditable.

Alternative considered: sticky last successful variant. Rejected per product
direction; free re-rank is preferred when availability changes.

### 4. Status and report consistency

Write status for every resolved pick change: normal context resolve, inline
`http.request` catalog-miss re-resolve, protocol fail-soft landed/non-landed
retry selection, and explicit failover switch. Include fields for
`reason`/`source` suffixes, excluded refs/count, and attempt where available.
Keep chat-visible reports deduped by episode/line.

### 3. Exhaustive eligible chain before fallback
The resolver chain (`chainAll`) represents all eligible candidates after availability,
latch, media, context, budget, provider, and protocol rules. Runtime failover SHALL
exhaust this chain in configured order before selecting `fallbackModel` or terminal
exhaustion, unless a safety cap applies.

- `tried` refs are never re-picked within the episode.
- `fallbackModel` is only selected by `resolveModel` when the eligible chain is
  statically unusable by rules or budget cannot fit; it is not a runtime shortcut.
- The safety cap `MAX_FAILOVER_ATTEMPTS` remains, but when it triggers before
  chain exhaustion the plugin reports degraded exhaustion with attempted/remaining
  counts and does not silently select `fallbackModel` unless policy allows.
- Each failure records its classified reason for the next-report line.

Alternative considered: unlimited retries. Rejected due to risk of infinite loops
on unstable providers.

## Risks / Trade-offs

- [Restore-on-success causes oscillation] → guard by prompt boundary, clear
  pendingReturn only on clean completion, keep failure restore path, cap retries.
- [Decision-table refactor regresses edge cases] → add sim scenarios before code,
  keep existing tests, add fuzz/invariant coverage for latch/retry/terminal.
- [Variant re-ranking surprises users] → explicit status/report evidence and docs;
  behavior is deterministic given availability/quota snapshots.
- [More status writes] → atomic writes already used; write only on resolved pick
  changes, not every hook.

## Migration Plan

1. Land tests/sims first (red).
2. Implement core decision table and v2 hook integration.
3. Update docs/schema and READMEs.
4. Run lint, tests, sim, build-core if shared core changes.
5. Rollback: revert change; no data migration. Auto-origin/status files remain
   backward-readable (unknown fields ignored).

## Open Questions

- Should "successful landed turn" be defined by `turn-finished` session event,
  absence of retry/response failure for that request, or both? (Recommendation:
  both where available; fallback to absence of plugin-recorded failure.)
