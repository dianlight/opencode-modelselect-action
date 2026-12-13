# Spec Delta

## Purpose

Defines how modelselect consumes host-reported waiting reasons so status and wait summaries name the real blocker instead of inferring it from form and permission events.

## ADDED Requirements

### Requirement: Host waiting reason takes precedence

When the host reports a `waitingOn` value for a session, the extension SHALL use it as the waiting reason in status views and wait summaries and SHALL NOT replace it with an event-derived guess.

#### Scenario: Page wait reported by host

- **WHEN** the host reports a session waiting on an agent page
- **THEN** the status source records that page waiting reason
- **AND** the wait summary does not claim the session waits on a form or permission

#### Scenario: Host reason disappears

- **WHEN** the host stops reporting a waiting reason while the local latch state is unchanged
- **THEN** the extension clears the host-derived waiting reason
- **AND** it keeps the local latch state for failover decisions

### Requirement: Existing wait contract is preserved

The extension SHALL keep the existing `contributes.waits` request and check wire contract while changing only the reason shown in summaries.

#### Scenario: Older host connects

- **WHEN** a host below the canary floor connects without `waitingOn`
- **THEN** the service answers waits from the request state and live latch reads as before
- **AND** no new manifest capability is requested
