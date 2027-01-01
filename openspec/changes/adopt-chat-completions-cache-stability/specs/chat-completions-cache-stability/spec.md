# chat-completions-cache-stability Specification

## Purpose

Adopt OpenCode v2.6.x Chat Completions prompt-cache stability and remove redundant modelselect cache-busting on supported paths.

## Requirements

### Requirement: Preserve host-stable prompt caches

For supported Chat Completions models, the proxy SHALL NOT mutate request fields in ways that invalidate the provider prompt cache across normal updates.

#### Scenario: Supported chat-completions update

- **WHEN** a request targets a supported Chat Completions model on a host with cache-stable updates
- **THEN** the proxy forwards the request without cache-busting mutation
- **AND** prompt cache continuity is preserved

### Requirement: Fallback for unsupported paths

The proxy MUST keep existing cache-integrity safeguards for paths without the host stability guarantee.

#### Scenario: Unsupported model or host

- **WHEN** cache-stable updates are not guaranteed
- **THEN** existing cache-integrity behavior applies
