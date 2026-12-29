# Proposal

## Why

OpenCode v2.6.0 aligns auto-compaction with official providers: 1M-context Claude models compact near 367k tokens and direct OpenAI GPT-6.1+ models cap at a 500k window. Modelselect's compaction buffer can disagree with those defaults, so a model can compact too late or too early.

## What Changes

- Align modelselect's compaction thresholds with the provider defaults where modelselect controls them.
- Keep an explicit user/config override.
- Add tests for Claude, OpenAI and a custom provider.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.11.2`.

## Capabilities

### New Capabilities

- `auto-compaction-defaults`: provider-aware compaction thresholds for routed models.

### Modified Capabilities

- `modelselect-compaction`: thresholds follow the model's provider defaults unless overridden.

## Impact

- `plugin/src/v2.js` compaction decisions.
- Shared routing/budget core.
- Tests and sim scenarios for compaction.

## Out of Scope

- Changing OpenCode's compaction engine.
- Changing the user's explicit compaction settings.
