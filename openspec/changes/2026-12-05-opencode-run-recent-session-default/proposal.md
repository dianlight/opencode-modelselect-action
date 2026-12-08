# Proposal

## Why

OpenCode v2.4.5 makes `opencode run` without `-m`, ACP clients, and API clients
that name no model use the model of the most recent session, and keeps a session
on the model it last ran on. Modelselect's GitHub Action preselects a model for
every OpenCode step and fails hard when the config has no entry. Scripted and
maintenance runs that omit the action now inherit a model chosen for a different
task, which breaks task-type routing and can send a paid task to a free model.

## What Changes

- Declare the OpenCode floor `>=2.4.5` for bundled and external servers; the
  OpenChamber SDK floor is canary `2.9.1-canary.20261207.50`, stable `>=2.9.0`.
- Keep the select-model action as the only default-model source for workflow
  steps; document that `opencode run` recent-session default is not a routing
  fallback.
- Add a maintenance check that fails when an OpenCode step has no resolved
  model from the action, so the recent-session default cannot silently win.
- Preserve the explicit `fallback-model` input as the only opt-in exception.
- Record the rule in the docs and in `docs/routing-flow.md` so CLI, TUI and
  action callers read the same contract.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).
- Minimum OpenCode: `>=2.4.5`, bundled or external (released 2026-12-04).

## Capabilities

### New Capabilities

- `opencode-run-recent-session-default`: scripted-run model inheritance
  contract for modelselect.

### Modified Capabilities

- `provider-model-selection`: action-resolved model wins over the host's
  recent-session default.

## Impact

- `github-action/action.yml`, `github-action/src/index.js`, `AGENTS.md`,
  `docs/routing-flow.md`.
- `scripts/opencode_maintenance.py`, `.github/workflows/`.

## Out of Scope

- Changing the host's recent-session default.
- Adding default models to `data/model-config.json`.
- UI changes.
