# plugin-http-response-intercept Specification

## Purpose

Define plugin-provided responses for model HTTP requests through the OpenCode
`session.http.request` hook, for bundled and external OpenCode servers.

## ADDED Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL provide response interception only when the serving OpenCode
instance is version `2.4.4` or newer, whether bundled by the extension or
started as an external shared service.

#### Scenario: Bundled OpenCode below the floor

- **WHEN** the bundled OpenCode server is older than `2.4.4`
- **THEN** the intercept branch is disabled
- **AND** requests use the existing proxy routing path

#### Scenario: External OpenCode at or above the floor

- **WHEN** an external OpenCode server runs version `2.4.4` or newer
- **THEN** the intercept branch is active for that server's plugin hooks

### Requirement: Hook-provided answer wins for the request

When the `session.http.request` hook sets `event.response`, the plugin MUST
return that response to OpenCode as the model answer and MUST NOT start upstream
transport for that request.

#### Scenario: Plugin answers a model request

- **WHEN** a model HTTP request reaches the hook and `event.response` is set
- **THEN** OpenCode receives the plugin-provided response
- **AND** no upstream model call is made

#### Scenario: Plugin declines to answer

- **WHEN** `event.response` is not set
- **THEN** the request continues through normal modelselect routing and failover

### Requirement: Interception is not persisted as a model pick

The interception branch MUST NOT persist the hook response as a session model
pick, override, or routing anchor, and MUST NOT change the virtual anchor for
later turns.

#### Scenario: Next turn after interception

- **WHEN** a request was answered by the hook
- **THEN** the next prompt resolves through the same virtual anchor as before

### Requirement: No body or credential logging

The intercept path MUST apply the proxy's existing security rules: response
bodies, request bodies, and credentials MUST NOT be logged.

#### Scenario: Hook response contains sensitive data

- **WHEN** a hook-provided response includes a token or full response body
- **THEN** plugin logs record only classification and outcome, not contents

### Requirement: Flow schema stays synchronized

This behavior SHALL be documented in `docs/routing-flow.md` with current and
target flow schemas; see that document for plugin/extension ownership and
failover behavior.

#### Scenario: Intercept ownership changes

- **WHEN** the intercept branch, floor, or failover handoff changes
- **THEN** `docs/routing-flow.md` is updated in the same change
