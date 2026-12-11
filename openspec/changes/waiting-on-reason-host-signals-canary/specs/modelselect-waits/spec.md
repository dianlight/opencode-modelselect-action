# Spec Delta

## MODIFIED Requirements

### Requirement: Checks answer from the body

The service SHALL answer `WAITS_CHECK_PATH` from the request's `state` plus a
live read of the latch or sync state, and MUST NOT persist any wait state. When
the host supplies a `waitingOn` reason for the session, the summary SHALL use
that reason instead of an event-derived guess.

#### Scenario: Service restarted between checks

- **WHEN** the service restarts after starting a wait
- **THEN** the next check answers correctly from the body alone

#### Scenario: State stays fresh

- **WHEN** a check fires while the latch or sync state changed
- **THEN** the answer carries the current state, not the state at start

#### Scenario: Host reason is present

- **WHEN** a check carries a host-reported `waitingOn` reason
- **THEN** the summary names that reason
- **AND** the service still keeps no wait state of its own
