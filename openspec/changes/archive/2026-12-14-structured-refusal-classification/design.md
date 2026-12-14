# Design

## Context

`core/failover.js`, `core/free-quota.js` (the `REFUSAL_RE` prose markers,
including the host note about omitted refusal evidence), and
`plugin/src/proxy.js` (structural-only inspection of 2xx bodies) currently
detect refusals from structural response shapes and prose markers. OpenCode
2.5.1 exposes an explicit content-filter finish that is a stronger signal.
See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Let the explicit OpenCode result decide the refusal branch.
- Keep the compatibility path for older servers without retrying normal prose.
- Record only the classification source, never response bodies.

**Non-Goals:**

- Changing quota latch TTLs, ranking or fallback selection.
- Removing the legacy refusal markers outright: they are retained only for
  the older/unknown-server failure-classification fallback below.

## Decisions

1. **Explicit result wins.** An OpenCode content-filter finish is checked before
   free-quota and invalid-request classification. Alternative: keep regex
   precedence. Rejected because a 2.5.1 refusal can be phrased as ordinary text.
2. **Compatibility sniffing stays behind a capability gate.** The existing
   structural/prose check runs only on servers below OpenCode 2.5.1 or with an
   unknown version — the same unknown-disables-the-new-branch convention as
   the 2.4.4 hook-response floor. It does not run merely because one turn on a
   2.5.1+ server lacks an explicit result, and it never classifies a 2xx
   success body. Alternative: per-turn absence of an explicit result. Rejected
   because a normal 2.5.1 answer discussing refusal evidence has no explicit
   result either.
3. **Status stores a source enum.** The status file records `explicit` or
   `inferred`; no bodies or tool output are copied.
4. **Evidence is never required.** An explicit content-filter finish alone
   classifies as refused; unavailable or omitted refusal evidence does not
   demote it to `inferred` or to a success.

## Risks / Trade-offs

- [Older/unknown server reports a prose refusal] → inferred path remains on
  the failure-classification path only; prose false positives are possible
  there and accepted for compatibility. On `>=2.5.1` servers prose — including
  the omitted-evidence note in a normal answer — never classifies.
- [Shared core drift] → regenerate vendored copies and rebuild bundles in the
  same change.
- [Flow drift] → update `docs/routing-flow.md` with current and target schemas.

## Migration Plan

Gate the explicit branch on OpenCode >=2.5.1 (unknown version keeps the
inferred fallback), add replay fixtures for explicit, explicit-with-omitted-
evidence, and prose-only answers, run sim, then regenerate vendored core and
plugin bundles. Rollback is a reverted config fence and restored fixtures.
