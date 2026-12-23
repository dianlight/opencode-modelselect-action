# copilot-image-model-routing-exclusion Specification

## Purpose

Keep Copilot image models out of the chat picker, Auto routing and title
generation while keeping them available for image generation.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL apply Copilot image-model exclusion only when the serving
OpenCode instance is version `2.6.4` or newer.

### Requirement: Exclusion from chat routing

The plugin MUST NOT select a Copilot image model for chat, Auto routing or title
generation, and SHALL keep it available for image-generation tasks.

#### Scenario: Auto routing

- **WHEN** Auto routing resolves a chat model
- **THEN** Copilot image models are excluded from candidates

#### Scenario: Image generation

- **WHEN** an image-generation task runs
- **THEN** Copilot image models remain selectable
