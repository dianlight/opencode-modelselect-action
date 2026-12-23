# prompt-cache-ttl-per-model Specification

## Purpose

Apply OpenCode's configurable prompt-cache TTL per provider/model in the
routing chain instead of a single global TTL.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL configure per-model prompt-cache TTLs only when the serving
OpenCode instance is version `2.2.0` or newer.

### Requirement: Per-model TTL

The plugin SHALL pass a cache TTL to the host per selected provider/model, and
MUST fall back to the host default when no value is configured.

#### Scenario: Configured TTL

- **WHEN** a model entry carries a prompt-cache TTL
- **THEN** the request uses that TTL

#### Scenario: Missing TTL

- **WHEN** no TTL is configured for the selected model
- **THEN** the host default TTL applies
