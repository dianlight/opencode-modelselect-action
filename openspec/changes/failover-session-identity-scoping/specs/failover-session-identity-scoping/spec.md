# failover-session-identity-scoping Specification

## Purpose

Scope quota latches and failover episodes by the namespaced session and
parent-session identity OpenCode sends with model requests, for bundled and
external OpenCode servers.

## ADDED Requirements

### Requirement: Minimum OpenCode version for identity headers

The plugin SHALL use namespaced session and parent-session identity headers
when the serving OpenCode instance is `1.18.34` or newer, whether bundled by
the extension or started externally.

#### Scenario: Supported bundled server

- **WHEN** the bundled OpenCode server is `1.18.34` or newer
- **THEN** the plugin reads the namespaced identity headers

#### Scenario: Older external server

- **WHEN** an OpenCode server older than `1.18.34` is in use
- **THEN** the plugin keeps its existing identity fallback

### Requirement: Latches and episodes use identity scope

When identity headers are present, the plugin MUST key quota latches and
failover episodes by the resolved identity scope instead of sharing one key.

#### Scenario: Parent and subagent run concurrently

- **WHEN** a parent session and its subagent send model requests
- **THEN** each request is keyed by its own namespaced identity
- **AND** a paid-limit latch on one does not exclude the other

#### Scenario: Headers absent

- **WHEN** no namespaced identity header is present
- **THEN** the plugin falls back to the existing keying

### Requirement: Identity is not persisted as a pick

Identity scope MUST NOT be persisted as a session model pick, override, or
virtual anchor.

#### Scenario: Next turn after a latched failure

- **WHEN** a request is latched under an identity scope
- **THEN** the next prompt still resolves through the same virtual anchor

### Requirement: Status reflects scope

Session status MUST report the effective identity scope and failover reports
MUST be deduped per scope.

#### Scenario: Status after an identity-scoped failover

- **WHEN** failover resolves a different candidate for an identity scope
- **THEN** status records the scope and selected pick

### Requirement: Flow schema stays synchronized

This behavior SHALL be documented in `docs/routing-flow.md` with current and
target flow schemas; see that document for plugin/extension ownership and
failover behavior.

#### Scenario: Identity scope changes

- **WHEN** identity keying, latch policy, or episode keying changes
- **THEN** `docs/routing-flow.md` is updated in the same change
