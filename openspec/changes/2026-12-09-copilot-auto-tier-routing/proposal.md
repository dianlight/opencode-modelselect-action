# Proposal

## Why

OpenCode `v2.5.0` (released 2026-12-09) adds Copilot Auto tier variants —
Efficiency, Balance and Intelligence — and makes the models load for
`COPILOT_GITHUB_TOKEN` connections.

The task-type → tier routing (`task-types.<name>.{go,free,think}`) predates the
Copilot Auto variants, so the routing layer has no mapping from a task class /
tier to a Copilot Auto tier choice.

## What Changes

- Map task types and tiers onto the Copilot Auto Efficiency/Balance/Intelligence
  variants during resolution.
- Keep the canonical Copilot Auto id as the pick while recording the variant.
- Keep the free/paid routing semantics unchanged.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261209.52`.
- Stable: OpenChamber `>=2.10.0` (released 2026-12-11; bundles OpenCode `2.5.1`, the first stable with Copilot Auto tiers).

## Capabilities

### New Capabilities

- `copilot-auto-tier-routing`: task-type routing maps onto Copilot Auto tiers.

### Modified Capabilities

- `provider-model-selection`: tier resolution accounts for Copilot Auto variants.

## Impact

- `plugin/src/`, `core/`, model config docs.

## Out of Scope

- Changing model scoring or task-type definitions.
- UI changes.

## Minimum OpenCode version

- `>=2.5.0` (released 2026-12-09).
