# Proposal

## Why

OpenCode 2.4.6 adds the experimental `classify` Code Mode tool and a
`"decision"` model type for bounded, machine-shaped decisions. Modelselect
currently picks task type/routing from local config and existing detection
paths; ambiguous prompts can still fall into a generic route when a cheap
decision classifier could provide a bounded hint.

## What Changes

- Add an optional, bounded routing hint path that can consult a decision/classify
  model only for ambiguous task-type detection.
- Gate the feature behind availability/capability checks and a config flag; when
  unavailable, routing behaves exactly as today.
- Constrain the classifier to a small fixed label set (existing task types) with
  timeout and strict schema validation; invalid/late answers are ignored.
- Never override explicit user selection, explicit `taskType`, agent-task-map
  picks, or existing hard routing rules.

## Minimum OpenCode version

- `>=2.4.6` (experimental `classify` / decision-model surface; fail-soft when
  absent).

## Capabilities

### New Capabilities

- `decision-routing-hint`: bounded decision-model hint for ambiguous task-type
  routing.

### Modified Capabilities

- `provider-model-selection`: task-type resolution may consume a validated
  decision hint when ambiguity remains.

## Impact

- `plugin/src/v2.js` (task detection/resolution gate).
- `plugin/src/task-detect.js` / shared routing helpers if hinting is factored.
- `config/task-types.yaml` and/or plugin config surface for the feature flag.
- `docs/routing-flow.md` (current/target evidence for hint path).
- Sim scenarios for available/unavailable/invalid/timeout classifier outcomes.

## Out of Scope

- Making classifier output authoritative over explicit picks.
- Adding new task types or changing scoring.
- Requiring a paid model for classification; default must be cheap/free-safe.
