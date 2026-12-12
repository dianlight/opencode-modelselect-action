# Tasks

## 1. Target rendering

- [ ] 1.1 Add a helper that renders a resolved model ref as an OpenCode automation `model` target (`providerID/modelID[#variant]`), and verify round-trip tests cover concrete refs and virtual anchors.
- [ ] 1.2 Add validation that rejects malformed targets and unknown task-type inputs, and verify failing cases are covered by tests.

## 2. Workflow/automation integration

- [ ] 2.1 Update workflow-model-routing docs/template to emit model targets via the helper/action resolution per phase, and verify the template references existing task types only.
- [ ] 2.2 Document precedence: explicit automation model target is used; modelselect virtual targets still route/fail over normally, and verify docs include both cases.

## 3. Verification

- [ ] 3.1 Add a sim or integration scenario showing an automation-run target resolving through modelselect (virtual anchor) and falling over on failure, and verify `npm run sim` passes.
- [ ] 3.2 Run relevant checks (`node --check` for touched JS, `npm test`, and `mise run lint-yaml` if YAML/templates changed); verify they pass.
