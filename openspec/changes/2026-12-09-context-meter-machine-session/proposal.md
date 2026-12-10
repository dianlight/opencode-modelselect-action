# Proposal

## Why

OpenChamber stable `v2.9.1` (released 2026-12-09) fixes the context meter to use
the right project and account for machine sessions, and the extension's context
budget / status rows must therefore resolve the effective concrete model behind a
routing alias (see the implemented
`2026-12-05-context-meter-effective-model-limit` change) before reading context and
completion limits.

Sessions that run on a paired machine were still budgeted against the local
project, which drifts from the host after a machine switch or a session move.

## What Changes

- Resolve the effective model for machine-run sessions before budget decisions.
- Keep the alias → concrete model resolution and the documented fallback.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261209.52`.
- Stable: OpenChamber `>=2.9.1` (released 2026-12-09).

## Capabilities

### New Capabilities

- `context-meter-machine-session`: context and budget follow the machine a session
  runs on.

### Modified Capabilities

- `context-meter-effective-model-limit`: effective model limits apply to machine-run
  sessions too.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, `docs/routing-flow.md`.

## Out of Scope

- Changing the host's context meter.
- Adding new model catalog entries.

## Minimum OpenCode version

- `>=2.4.6`, bundled or external (released 2026-12-08).
