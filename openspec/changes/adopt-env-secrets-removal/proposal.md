# Proposal

## Why

OpenCode 2.6.7 removes the opt-in `env_secrets` experiment entirely, including
`Settings → Secrets`, `/secret`, and stored values on upgrade. The modelselect
plugin already moved secret execution to in-memory (`secret-in-memory-execution`),
so any remaining `env_secrets` references or settings-UI surfaces are now dead
code and a source of drift.

## What Changes

- Remove all remaining `env_secrets` references from plugin, extension, and
  shared core.
- Remove secret-persistence settings UI surfaces that depended on the experiment.
- Update docs to reflect that in-memory execution is the sole path.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `secret-execution`: sole in-memory path; no env_secrets fallback.

## Impact

- `plugin/src/`, `openchamber-modelselect/`, `core/`, tests, docs.

## Out of Scope

- Changing secret execution semantics or adding new secret storage backends.
