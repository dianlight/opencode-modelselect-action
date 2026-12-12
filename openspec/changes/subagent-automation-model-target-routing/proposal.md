# Proposal

## Why

OpenCode 2.4.6 lets subagent prompt automations set a target `model` using
`providerID/modelID[#variant]`. Modelselect already computes task-appropriate
models, and `workflow-model-routing` proposes phase-to-task-type mapping, but
there is no concrete contract for emitting OpenCode automation model targets or
for preserving modelselect routing/failover semantics when automations pick a
model.

## What Changes

- Define how modelselect-resolved task picks map to OpenCode subagent automation
  `model` targets (`providerID/modelID[#variant]`).
- Add a small helper/template contract that renders automation-ready model
  targets from task type/tier resolution (action/config source of truth).
- Specify precedence: explicit automation model target wins over inherited
  session model; modelselect routing/failover rules still apply when the target
  is a modelselect virtual anchor or routed ref.
- Document the mapping for workflow/automation authors and add validation checks.

## Minimum OpenCode version

- `>=2.4.6` (subagent automation `model` target support).

## Capabilities

### New Capabilities

- `automation-model-target`: resolved modelselect picks can be emitted as
  OpenCode automation model targets.

### Modified Capabilities

- `workflow-model-routing`: workflow phase mapping includes automation target
  rendering and precedence rules.

## Impact

- `github-action/` or shared helper used by workflows/templates for rendering
  targets.
- `docs/` workflow template / README / AGENTS guidance for automation authors.
- `plugin/src/v2.js` only if runtime handling needs to recognize automation
  target provenance.
- Tests for target rendering/parsing and sim coverage for automation-targeted
  sessions.

## Out of Scope

- Changing OpenCode automation schema.
- Auto-rewriting user-authored automations in place.
- Replacing task-type scoring or the select-model action contract.
