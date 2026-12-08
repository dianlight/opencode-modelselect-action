# Proposal

## Why

OpenChamber v2.9.0 fixes the header context meter using a routing alias's limit
for models such as GitHub Copilot Auto. Modelselect keeps its own context and
completion limits for routing and status, and currently treats an alias's limit
as the effective limit when the alias is the resolved pick. The host fix makes
the effective model the source of truth; the extension must follow it so its
budget and status rows agree with the header.

## What Changes

- Resolve the effective concrete model behind a routing alias before reading
  context and completion limits for budget decisions.
- Prefer the gateway model list values for that concrete model, then the local
  catalog, and keep a documented fallback only when both are absent.
- Report the effective limit source in the status tooltip without adding a row.
- Keep alias identity in the pick row so the user still sees what was chosen.
- Document the precedence in `docs/routing-flow.md`.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).

## Capabilities

### New Capabilities

- `context-meter-effective-model-limit`: effective model limits drive routing
  budget and status.

### Modified Capabilities

- `gateway-context-window-from-model-list`: gateway limits are read for the
  concrete model behind an alias.
- `routing-instruction-budget`: budget uses the effective limit, not the alias
  limit.

## Impact

- `plugin/src/v2.js`, `plugin/src/shared/core/`.
- `openchamber-modelselect/service/src/view.js`, `docs/routing-flow.md`.
- Tests under `plugin/test/`, `openchamber-modelselect/test/`.

## Out of Scope

- Changing the host's context meter.
- Adding new model catalog entries.
- UI changes.
