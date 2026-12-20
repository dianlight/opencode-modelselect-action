# Proposal

## Why

`modelselect/auto-free-first` and `modelselect/auto-go-first` are legacy session anchors that pin free-first or go-first resolution. They are superseded by `modelselect/auto-rosetta` (which inherits the configured preference and uses normal task routing) and by the specialized model-type anchors. Keeping them around means maintaining parallel code paths, tests, and documentation for behavior that the newer anchors already cover. Marking them deprecated now (while still selectable with a warning) gives users a migration window before removal.

## What Changes

- Mark `auto-free-first` and `auto-go-first` as **deprecated** in the plugin model registration, docs, and help text; emit a deprecation warning when either is selected, while keeping both selectable.
- Add a new capability `retire-virtual-anchors` covering the deprecation and eventual removal contract.
- (Later, in a follow-up change) Remove both anchors and clean up all now-unused code, config, tests, sim scenarios, and documentation references.

## Capabilities

### New Capabilities

- `retire-virtual-anchors`: Deprecation and removal contract for `auto-free-first` and `auto-go-first` virtual anchors — what must remain selectable, what warnings must fire, and what code/config/tests/docs must be cleaned up on removal.

### Modified Capabilities

None.

## Impact

- `plugin/src/v2.js` (registration, preference pinning, deprecation warning)
- `plugin/README.md`, `docs/routing-flow.md` (labels/docs)
- `openchamber-modelselect/service/src/chain.js`, `openchamber-modelselect/README.md` (chain adapter, docs)
- `.openchamber/workflows/*.js` (workflow model references)
- `sim/scenarios/` and `sim/fuzz/` (test references)
- `plugin/test/` (test references)
- `AGENTS.md`, `CHANGELOG.md` (documentation)

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: `@openchamber/sdk` `>=2.8.2`.

@4@<|end|><|start|><|start|>assistant to=shell<|channel|>analysis <|constrain|>xml<|message|><rfl:parameter name="command">
cd /Users/ltarantino/Documents/Sources/opencode-modelselect-action && cat > openspec/changes/retire-auto-free-go-first-anchors/.openspec.yaml <<'EOF'
x-minOpenchamberSdk:
  canary: ">=2.8.2-canary.0"
  stable: ">=2.8.2"
EOF
cat openspec/changes/retire-auto-free-go-first-anchors/.openspec.yaml