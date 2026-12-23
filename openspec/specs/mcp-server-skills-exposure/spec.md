# mcp-server-skills-exposure Specification

## Purpose

Expose skills provided by connected MCP servers through the modelselect
extension without a feature flag.

## Requirements

### Requirement: Minimum OpenCode version

The extension SHALL register MCP-server-provided skills only when the serving
OpenCode instance is version `2.6.0` or newer.

### Requirement: Skill namespacing

The extension SHALL namespace MCP-server skills as `<server>:<skill>` and MUST
avoid collisions with built-in skills.

#### Scenario: MCP server exposes a skill

- **WHEN** a connected MCP server publishes a skill
- **THEN** the extension lists it under the server namespace

#### Scenario: Collision

- **WHEN** two servers publish the same skill name
- **THEN** both remain available under distinct namespaces
