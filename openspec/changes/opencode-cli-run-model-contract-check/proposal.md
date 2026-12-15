# Proposal

## Why

OpenCode 2.4.5 makes `opencode run` calls that name no model (including ACP
and API clients) inherit the most recent session's model. Modelselect already
requires every workflow OpenCode step to carry an action-resolved model and
fails hard with no entry, unless an explicit `fallback-model` input is given.
`2026-12-05-opencode-run-recent-session-default` states the contract, but
nothing mechanical stops a new workflow step or script from silently relying
on the host's recent-session default for a differently-tasked session.

## What Changes

- Add a maintenance/script contract check that fails when an OpenCode run step
  carries no action-resolved model (`steps.resolve.outputs.model` or
  equivalent), so the recent-session default cannot silently win.
- Keep the explicit `fallback-model` input as the only opt-in exception; the
  check recognizes it the same way `opencode-maintenance.yaml` already uses it.
- Document the contract in `AGENTS.md` and `docs/routing-flow.md` so CLI, TUI
  and action callers read the same rule.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.10.1` (no canary-only surface required).
- Stable: OpenChamber `>=2.10.1` (released 2026-12-14).
- Canary floor (original, via `2026-12-05-opencode-run-recent-session-default`):
  `@openchamber/sdk` `2.9.1-canary.20261207.50`, stable `>=2.9.0`.
- Minimum OpenCode: `>=2.4.5`, bundled or external.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `provider-model-selection`: the action-resolved model requirement gains a
  mechanical check; the host recent-session default is never a fallback.

## Impact

- `scripts/opencode_maintenance.py`; `.github/workflows/` only where a step
  lacks a resolved model.
- `AGENTS.md`, `docs/routing-flow.md`, `github-action/README.md`.
- Complements `2026-12-05-opencode-run-recent-session-default`; does not
  supersede it.

## Out of Scope

- Changing the host's recent-session default.
- Adding default models to `data/model-config.json`.
- Changing select-model action resolution or the `fallback-model` escape hatch.
