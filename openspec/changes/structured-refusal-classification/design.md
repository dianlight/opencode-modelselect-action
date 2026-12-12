# Design

## Context

`core/failover.js` and `plugin/src/proxy.js` currently detect refusals from
structural response shapes and prose markers, including the host note about
omitted refusal evidence. OpenCode 2.5.1 exposes an explicit content-filter
finish that is a stronger signal. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Let the explicit OpenCode result decide the refusal branch.
- Keep the compatibility path for older servers without retrying normal prose.
- Record only the classification source, never response bodies.

**Non-Goals:**

- Changing quota latch TTLs, ranking or fallback selection.
- Removing the legacy refusal markers.

## Decisions

1. **Explicit result wins.** An OpenCode content-filter finish is checked before
   free-quota and invalid-request classification. Alternative: keep regex
   precedence. Rejected because a 2.5.1 refusal can be phrased as ordinary text.
2. **Compatibility sniffing stays behind the explicit path.** The existing
   structural check runs only when no explicit result is present. This preserves
   older hosts without allowing prose-only matches to fail over.
3. **Status stores a source enum.** The status file records `explicit` or
   `inferred`; no bodies or tool output are copied.

## Risks / Trade-offs

- [Older server reports prose refusal] → inferred path remains, but prose-only
  false positives are accepted for compatibility.
- [Shared core drift] → regenerate vendored copies and rebuild bundles in the
  same change.
- [Flow drift] → update `docs/routing-flow.md` with current and target schemas.

## Migration Plan

Gate on OpenCode >=2.5.1, add replay fixtures for explicit and prose-only
answers, run sim, then regenerate vendored core and plugin bundles. Rollback is
a reverted config fence and restored fixtures.
