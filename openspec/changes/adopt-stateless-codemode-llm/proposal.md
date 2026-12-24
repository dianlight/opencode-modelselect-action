# Proposal

## Why

OpenCode 2.6.5 makes Code Mode `llm()` calls stateless so they no longer
create temporary session history, while still recording usage against the
parent session. The modelselect plugin invokes `llm()` in routing and
failover paths; stateless calls reduce session-history bloat and simplify
cleanup.

## What Changes

- Update `llm()` call sites to rely on stateless behavior (no temporary
  session history created).
- Remove any session-history cleanup workarounds around `llm()` calls.
- Verify usage is still recorded against the parent session.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `llm-invocation`: stateless by default; no session-history side effects.

## Impact

- `plugin/src/`, tests.

## Out of Scope

- Changing `llm()` model selection or routing logic.
