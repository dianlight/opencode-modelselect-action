# session-instructions-entry Specification

## Purpose

Let the plugin attach, update and remove keyed session instructions through
OpenCode's `ctx.session.instructions.entry.*` API instead of editing the system
prompt, preserving prompt-cache stability and surviving compaction/reverts.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL use the session instructions entry API only when the serving
OpenCode instance is version `2.2.0` or newer. Below that floor the plugin falls
back to the existing system-prompt handling.

### Requirement: Keyed instruction lifecycle

The plugin SHALL create, list and remove named instruction entries per session
through the host API, and MUST NOT mutate the system prompt to inject them.

#### Scenario: Attach an instruction

- **WHEN** the plugin registers a routing instruction entry for a session
- **THEN** the host lists it under the entry namespace
- **AND** the system prompt body is unchanged

#### Scenario: Remove an instruction

- **WHEN** the plugin removes the entry
- **THEN** the host no longer lists it
- **AND** no cache-busting edit remains

### Requirement: Cache stability

Instruction entries SHALL NOT invalidate the cached prompt prefix when added,
updated or removed.

#### Scenario: Failover after instruction change

- **WHEN** a model failover re-resolves after an instruction entry changed
- **THEN** the cacheable prefix remains byte-stable
