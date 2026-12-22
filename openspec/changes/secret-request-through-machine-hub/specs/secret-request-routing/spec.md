# Spec Delta

## Purpose

Route password and token requests through the OpenChamber machine hub so a
secret reaches only the command that needs it and is never persisted.

## ADDED Requirements

### Requirement: Request secrets through the machine hub

When the extension runs against a paired machine whose host offers the machine
hub, it SHALL request passwords and tokens through that hub and MUST NOT write
the answer to the managed config or any log.

#### Scenario: Paired machine answers a request

- **WHEN** a command needs a token and the host offers the machine hub
- **THEN** the extension opens a hub request
- **AND** only the requesting machine receives the decrypted answer
- **AND** the answer is passed only to that command

### Requirement: Resolution precedence

The extension SHALL resolve a secret in this order: an in-memory hub answer, a
persisted write-only token, then the environment.

#### Scenario: Host without the hub

- **WHEN** the host does not offer the machine hub
- **THEN** the persisted write-only token is used
- **AND** the existing reload path applies

#### Scenario: Secret is never logged

- **WHEN** a secret is resolved or a command fails
- **THEN** the secret value does not appear in logs, errors or status output
