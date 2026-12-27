# Proposal: model-type-task-compatibility-canary

## Why

OpenCode v2.6.7 and the OpenChamber canary release introduce enhanced model type capabilities and task-aware routing. The modelselect plugin currently routes each turn independently without considering model type compatibility with task requirements, leading to suboptimal model selection and frequent failures when the selected model lacks the necessary capabilities.

## What Changes

- Add model type compatibility evaluation to the virtual anchor routing pipeline
- Implement task type detection from prompts (code, vision, decision, embedding, etc.)
- Order the candidate chain to prefer models whose `model_type` matches the detected task type
- Add graceful failover when no compatible model is available
- Record `+model-type-compatible` or `–model-type-mismatch` in status source markers

## Minimum OpenChamber SDK

- Canary: `@openchamber/sdk` `2.12.1-canary.20261225.71`
- Stable: N/A (canary-only feature)

## Capabilities

### New Capabilities

- `model-type-compatible-routing`: defines how the plugin selects models based on type compatibility with task requirements
- `task-type-inference`: automatic detection of required model type from task prompt content

### Modified Capabilities

- Virtual anchor resolution: includes type compatibility check step before final model selection
- Candidate chain ordering: prefers models with matching `model_type`

## Impact

- `plugin/src/v2.js` routing and failover paths
- `plugin/src/proxy.js` candidate selection with type awareness
- `openchamber-modelselect/service/src/` status reporting and model catalog enrichment