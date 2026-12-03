# Design

## Context

OpenCode `2.4.4` adds `event.response` on `session.http.request`. Modelselect
already routes model HTTP through its plugin proxy; the external OpenCode server
mode means the same hook runs outside the extension process. See
`docs/routing-flow.md` for the current ownership and failover flow; the target
flow adds a plugin-answer branch before upstream transport.

## Goals / Non-Goals

**Goals:**

- Return a hook-provided response as the model answer, on bundled or external
  OpenCode servers.
- Keep all existing anchors, translation proxies, and failover ordering intact
  for requests the hook does not answer.
- Record interception in status and failover reports.

**Non-Goals:**

- Replacing translation proxies or changing ranking/config.
- Changing host fetch runtime, UI, or effect-client internals.

## Decisions

- Hook response wins for the current request only; it is never persisted as a
  model pick or override.
- No response set means normal proxy routing continues, including
  `auto-llm-bridge` and `auto-rosetta` translation paths.
- Both response and stream responses are passed through unchanged; the plugin
  does not re-encode bodies.
- Canary floor gating: below OpenCode `2.4.4` the hook surface is absent, so the
  feature is disabled rather than degraded.

## Risks / Trade-offs

- Hook code runs on every model request; keep the default path cheap and
  side-effect free when no response is set.
- Interception must not log bodies or credentials; reuse proxy security rules.

## Migration Plan

Apply at the declared canary floor, add sim scenarios, update
`docs/routing-flow.md` in the same change, verify `npm run sim`, then archive
once the stable SDK floor ships.

## Open Questions

(none)
