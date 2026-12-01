# Proposal

## Why

Virtual-anchor sessions (`modelselect/auto-free-first`, `auto-go-first`) can lose
fluid routing after protocol fail-soft: the session lands on a real model for the
immediate rescue, but anchor restoration currently depends on later failure paths.
Failover behavior is also split across `http.request`, `http.response`, and
`retry`, and same-model provider variants can flap between turns (observed:
`opencode-go/beam-free` vs `opencode/beam-free` with identical excluded refs),
making recovery noisy and less predictable. The current hard cap
(`MAX_FAILOVER_ATTEMPTS=12`) can also stop before every eligible candidate is tried.

## What Changes

- Restore the auto anchor after a successful landed fail-soft turn, at the next
  prompt boundary, while keeping loop breakers (`protocolRetry` TTL, attempt caps).
- Unify failover decisions into one pure decision table consumed by all hooks and
  proxy stateless paths: classify kind, latch policy, retry/refresh/report/terminal.
- Require exhaustive eligible-chain traversal before fallback/terminal: every
  candidate passing availability, latch, media, context, budget, provider, and
  protocol rules is tried in order; `fallbackModel` is selected only when no
  eligible candidate remains or the chain is statically unusable by rules.
- Re-rank same-model provider variants freely when quotas/availability refresh;
  do not pin variants by session stickiness.
- Write status/telemetry on every resolved pick change, including inline
  catalog-miss re-resolves and fail-soft outcomes; dedupe user-visible reports.
- Update `docs/routing-flow.md` in the same change with evidence-marked current
  and target flow schemas.

## Out of Scope

- Changing model ranking scores or task-type config semantics.
- Adding providers or changing OpenChamber SDK contracts/surfaces.
- Rewriting proxy transport or non-routing extension UI features.
- Voice input or microphone capabilities.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.1-canary.20261126.32`.
- Stable: OpenChamber `>=2.8.1`.
- No new SDK surface is required; the baseline matches the repo pin.

## Capabilities

### New Capabilities

- `fluid-virtual-failover`: fluid, error-recovering failover for virtual-anchor
  sessions with anchor restore-on-success, exhaustive eligible-chain traversal,
  and unified decision handling.

### Modified Capabilities

- `provider-model-selection`: clarify variant re-ranking on quota/availability
  refresh and status observability expectations for failover picks.

## Impact

- `plugin/src/v2.js`, `plugin/src/proxy.js`, shared routing/core decision helpers.
- `plugin/test/*`, `sim/scenarios/plugin/*`, `sim/fuzz/*` as needed.
- `docs/routing-flow.md`, `plugin/README.md`, `openchamber-modelselect/README.md`, `AGENTS.md`.
