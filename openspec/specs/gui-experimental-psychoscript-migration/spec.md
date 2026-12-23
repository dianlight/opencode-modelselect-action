# gui-experimental-psychoscript-migration Specification

## Purpose

Migrate extension GUI-plugin imports to OpenCode's Psychoscript module path.

## Requirements

### Requirement: Minimum OpenCode version

The extension SHALL use the Psychoscript GUI module path only when the serving
OpenCode instance is version `2.6.0` or newer.

### Requirement: Import path

The extension SHALL import GUI helpers from `@opencode/plugin/gui-experimental/*`
and MUST NOT import the legacy `@opencode/plugin/gui*` paths on supported
hosts.

#### Scenario: Supported host

- **WHEN** the host is OpenCode 2.6.0 or newer
- **THEN** GUI imports resolve from `@opencode/plugin/gui-experimental/*`

#### Scenario: Older host

- **WHEN** the host is older than 2.6.0
- **THEN** the extension keeps the legacy GUI import path
