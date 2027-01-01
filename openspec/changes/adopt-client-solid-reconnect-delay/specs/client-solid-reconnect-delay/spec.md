# client-reconnect-delay Specification

## Purpose

Wire `reconnectDelay` for OpenCode solid client connections used by the modelselect extension/service.

## Requirements

### Requirement: Explicit reconnect delay

Client connections created by modelselect SHALL pass an explicit `reconnectDelay` value.

#### Scenario: Connection setup

- **WHEN** the service/extension creates an OpenCode client connection
- **THEN** `createClientConnection` receives `reconnectDelay`
- **AND** the value is finite and positive

### Requirement: No behavior regression

Adding reconnect delay MUST NOT change successful connection behavior.

#### Scenario: Healthy connection

- **WHEN** the connection is healthy
- **THEN** no reconnect is triggered
- **AND** existing status/control flows behave as before
