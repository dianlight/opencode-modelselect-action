# Proposal

## Why

OpenCode 2.6.0 adds image generation across providers (Meta Muse Video 2,
Google Interactions, DeepInfra) and OpenCode 2.6.4 supports GitHub Copilot
image models, excluding them from chat picker, Auto routing, and title
generation. The modelselect plugin routes specialized model types including
image, but does not yet handle provider image generation surfaces or the
exclusion rules.

## What Changes

- Route image-generation model types through the plugin while honoring the
  exclusion of image models from chat picker, Auto routing, and title generation.
- Support provider image generation surfaces in the model registry.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `model-type-task-compatibility`: image generation models handled correctly.

## Impact

- `plugin/src/`, `core/`, `scripts/`, tests.

## Out of Scope

- Adding image generation UI.
