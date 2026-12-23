# custom-provider-model-discovery Specification

## Purpose

Use OpenCode's `providers.<id>.discovery` for automatic model discovery on
custom providers instead of static catalog rows.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL enable custom-provider discovery only when the serving
OpenCode instance is version `2.6.0` or newer.

### Requirement: Discovery-driven catalog

The plugin SHALL request model discovery for a custom provider when the host
supports it, and MUST fall back to the static gateway catalog otherwise.

#### Scenario: Discovery available

- **WHEN** a custom provider declares discovery support
- **THEN** its models come from the host discovery result

#### Scenario: Discovery absent

- **WHEN** discovery is unavailable
- **THEN** the static gateway catalog is used
