# Design

## Context

OpenCode 2.5.1 surfaces Claude Agent plan limits as quota errors that include a
reset time and must not be retried on the same model. Modelselect already owns
quota/failure classification in `core/free-quota.js` and applies it through
`core/failover.js`, `plugin/src/proxy.js`, and `plugin/src/v2.js`. The latch
TTL is currently fixed per signal class.

## Goals / Non-Goals

**Goals:**

- Make plan-limit quota classification explicit and deterministic.
- Bound the latch to the provider reset window when available.
- Preserve existing failover/re-resolve behavior after latching.
- Keep the change fail-soft for hosts that do not emit reset metadata.

**Non-Goals:**

- Reworking the whole quota subsystem or adding a new quota provider.
- Reading account billing state from Claude Agent directly.
- Retrying the same exhausted model before reset.

## Decisions

1. **Classify before generic quota prose.** Add a narrow plan-limit detector in
   `core/free-quota.js` that recognizes Claude Agent plan-limit quota errors and
   extracts `resetAt`/`retryAfterMs` from structured fields or bounded headers.
   Alternative: rely on existing `QUOTA_BODY_RE`. Rejected because it cannot
   recover reset time and can misclassify new wording.
2. **Reset window wins over fixed TTL.** `decideFailover` carries a
   `latch.untilMs`/`latch.ttlMs` derived from reset metadata; callers write that
   TTL. Alternative: keep fixed 12h/1h TTL. Rejected because OpenCode already
   knows the reset time and a fixed window is either too long or too short.
3. **No body persistence.** Status/exclusion records store source, kind, status,
   reset timestamp/duration, and ref only. Alternative: store raw error body for
   debugging. Rejected by privacy/logging rules.
4. **Same-ref retry remains blocked.** The existing tried-ref/failover arm keeps
   the exhausted ref out of the next re-resolution until reset/expiry.

## Risks / Trade-offs

- [Reset field shape differs across providers] → accept only bounded numeric/ISO
  timestamps and known retry-after units; fall back to fixed TTL.
- [Clock skew makes reset appear past/far future] → clamp to a min/max window
  (e.g. 30s..24h) and record the clamped source.
- [Vendored core drift] → edit `core/`, regenerate vendored copies, rebuild
  bundles, run `build-core-check`.

## Migration Plan

Land classifier + tests, update flow docs, regenerate core/bundles, run sim and
plugin/extension tests. Rollback is reverting the classifier and TTL plumbing.
