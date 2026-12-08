# Proposal

## Why

OpenChamber v2.9.0 makes saved workflows durable: a workflow can start on its
own, stop and ask a question, and keep that question across restarts and
updates. Scheduled tasks can also skip a run with a Run only if command. The
archived modelselect schedule changes solved wake cadence with `service.schedule`
and host automations; the new capability is workflow lifetime and the question
that survives a restart, which those changes never covered. Routing automation
needs to express a model choice as a durable workflow step instead of a
manifest cron entry with a local throttle.

## What Changes

- Add a routing workflow template that uses the select-model action per phase
  and records the picked model, task type and tier in the workflow output.
- Use a durable question step when a routing decision needs the user, so the
  answer survives a host restart or extension update; see `docs/routing-flow.md`.
- Use Run only if to skip a routing refresh when no project is open or the
  model config has not changed, preserving the existing 30 s throttle intent.
- Keep manifest schedule entries for hosts below the floor; do not reintroduce
  `keepRunning` or an extension-side timer.
- Extend, rather than archive, the existing `service-schedule-refresh` and
  `plugin-routing-automations` capabilities with the durable question path.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).

## Capabilities

### New Capabilities

- `durable-workflow-routing`: routing choices and questions survive restarts.

### Modified Capabilities

- `plugin-routing-automations`: automations can use durable workflow steps.
- `service-schedule-refresh`: refresh cadence can skip runs with Run only if.
- `workflow-model-routing`: phase models come from the select-model action.

## Impact

- `plugin/src/v2.js`, `openchamber-modelselect/service/src/main.js`.
- `docs/workflows/`, `docs/routing-flow.md`, sim scenarios under
  `sim/scenarios/plugin/`.

## Out of Scope

- Replacing the schedule contract on older hosts.
- Changing model ranking or task config.
- UI changes.
