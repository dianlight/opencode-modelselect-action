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

### Requirement: Subagent lifecycle via host waiting reason

When the host reports a parent session waiting on a subagent, the extension
SHALL derive the subagent lifecycle from that host reason: a starting
subagent reads as pending, and an idle-stopped subagent resolves the parent
wait as finished. The extension SHALL NOT infer these states from wall-clock
timers or its own process tracking. (Folds in the superseded
`agent-process-lifecycle` change.)

#### Scenario: Starting subagent

- **WHEN** the host reports the parent waiting on a subagent that has not
  yet started running
- **THEN** the extension reports the session as pending rather than failed

#### Scenario: Idle-stopped subagent

- **WHEN** a subagent stops after going idle and the host clears the parent
  session's waiting-on-subagent reason
- **THEN** the parent session's wait resolves as finished

### Requirement: Existing wait contract is preserved

The extension SHALL keep the existing `contributes.waits` request and check wire contract while changing only the reason shown in summaries.

#### Scenario: Older host connects

- **WHEN** a host below the floor connects without `waitingOn`
- **THEN** the service answers waits from the request state and live latch reads as before
- **AND** no new manifest capability is requested
