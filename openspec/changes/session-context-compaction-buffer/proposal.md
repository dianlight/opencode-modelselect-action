# Proposal

## Why

OpenCode v2.2.5 supports `compaction: { buffer: "20%" }` in `opencode.json`
to keep a share of each model's context window free, and v2.6.0 sizes session
compaction from the provider's reported token count. The modelselect extension
does not yet expose or honor a per-model compaction buffer, leading to
inconsistent context handling across models with different window sizes.

## What Changes

- Add a per-model compaction buffer setting to the model routing config,
  expressed as a percentage of the model's context window.
- Apply the buffer automatically when the selected model's context window is
  known from the registry.
- Surface the effective buffer in the status section for the active model.

## Out of Scope

- Changing OpenCode's compaction algorithm.
- Adding token-count overrides.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.3-canary.20261223.68`.
- Stable: OpenChamber `>=2.11.2`.

## Capabilities

### New Capabilities

- `session-context-compaction-buffer`: defines per-model compaction buffer
  handling in the extension.

### Modified Capabilities

(none)

## Impact

- `core/` model registry and config generation.
- `plugin/src/` routing budget logic.
- `openchamber-modelselect/service/src/` status reporting.
