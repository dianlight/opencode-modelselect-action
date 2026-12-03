# Design

## Context

OpenCode `v1.18.34` sends namespaced session and parent-session identity
headers with model requests. The plugin currently keys latches and failover
episodes without that identity. See `docs/routing-flow.md` for the current
ownership and failover flow; the target flow adds identity scope to episode
and latch keys.

## Goals / Non-Goals

**Goals:**

- Scope quota latches and failover episodes by namespaced session and
  parent-session identity when present.
- Fall back to current keying when headers are absent.
- Keep agent overrides and virtual anchors unchanged.

**Non-Goals:**

- Changing host-side identity generation or header names.
- Changing quota rules, ranking, or UI.

## Decisions

- Prefer the most specific identity available: session identity first, then
  parent-session identity, then the existing fallback key.
- Subagent identity never inherits its parent's paid-limit latch.
- Identity scope is metadata only; it is never persisted as a model pick.

## Risks / Trade-offs

- More keys mean more latch entries; expire them with the existing TTL.
- Hosts below the floor keep the old behavior; gate on header presence.

## Migration Plan

Apply at the declared floor, add sim scenarios, update `docs/routing-flow.md`
in the same change, verify `npm run sim`, then archive.

## Open Questions

(none)
