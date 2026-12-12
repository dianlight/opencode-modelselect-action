# Design

## Context

Workflow/automation authors need a concrete way to use modelselect task routing
when OpenCode automations can set `model`. The target format is
`providerID/modelID[#variant]`. Modelselect owns task-type selection and can
resolve to concrete or virtual model refs.

## Goals / Non-Goals

**Goals:**

- Produce valid automation `model` targets from modelselect resolution.
- Keep task-type routing the source of truth.
- Preserve failover/virtual-routing behavior for modelselect-owned targets.

**Non-Goals:**

- Introducing a new model-selection engine.
- Forcing all automations through modelselect.

## Decisions

1. **Render from resolved refs, not hand-written strings.** A helper formats the
   action/config resolution into `providerID/modelID[#variant]`. Alternative:
   document manual strings only. Rejected because it drifts from config.
2. **Explicit target precedence is preserved.** If an automation sets `model`,
   that target is used for that automation run; if it points to modelselect
   virtual anchors, normal virtual routing/failover applies. Alternative:
   ignore automation model and always use session model. Rejected because it
   breaks OpenCode 2.4.6 semantics.
3. **Phase mapping uses existing task types.** Reuse `workflow-model-routing`
   mapping (`quick/explore`, `deep/plan`, `test/review`) rather than a parallel
   table.
4. **Validation at template/action boundary.** Reject malformed targets and
   unknown task refs in maintenance/template checks.

## Risks / Trade-offs

- [Variant suffix mismatch] → parse/render with existing model-ref helpers and
  round-trip tests.
- [Users hard-code stale targets] → docs prefer helper/action output over
  literals.
- [Virtual target confusion] → document when to emit concrete refs vs
  `modelselect/auto-*` anchors.

## Migration Plan

Add renderer/helper, update docs/templates, add tests. Rollback is removing the
helper and keeping docs as guidance only.
