# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` adds an SDK read surface for a
session's workflow runs. Modelselect has workflow-routing proposals, but its
status and pick views cannot tell whether a routed session belongs to a
workflow run or which phase is active, so workflow-driven picks are
indistinguishable from ordinary session picks in diagnostics.

## What Changes

- Read the session's workflow runs behind a capability check and enrich the
  status/pick diagnostic fields with run and phase identifiers when present.
- Keep the read side-effect free: no model change, no routing decision and no
  attempt to write back to a workflow run.
- Fail soft on hosts without the read surface and on missing or denied runs;
  the existing status output stays unchanged.
- Add a sim scenario for a routed workflow session and one for an older host.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). The workflow-run read surface is canary-only at the time of
  writing; remove the `-canary` postfix and set a stable floor once it
  graduates.

## Capabilities

### New Capabilities

- `workflow-run-read-diagnostics`: a routed session can expose its workflow
  run and phase identifiers in diagnostics without changing routing.

### Modified Capabilities

- `modelselect-status-view`: diagnostic fields may include workflow run
  identity when the host provides it.

## Impact

- `openchamber-modelselect/service/src/` status and pick builders, rebuilt
  service bundle, service tests and sim scenarios.

## Out of Scope

- Changing workflow routing or phase model selection.
- Creating, updating or cancelling workflow runs.
- Adding new Work Status rows or host UI.

@34@