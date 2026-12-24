# Proposal

## Why

OpenCode 2.6.4 adds GitHub Copilot image models for image generation (and
image editing when advertised), exposing them under image models and
`generate_image` while excluding them from the chat picker, Auto routing, and
title generation. The existing `copilot-image-model-routing-exclusion` spec
needs updating to account for image models now being available.

## What Changes

- Update copilot image model routing exclusion to allow image generation
  while still excluding from chat picker, Auto routing, and title generation.
- Add image model handling in the routing chain for Copilot.
- Update model type filtering for copilot image models.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `copilot-image-model-routing`: image models allowed for generation.

## Impact

- `plugin/src/`, `core/`, tests.

## Out of Scope

- Changing Copilot authentication or provider setup.
