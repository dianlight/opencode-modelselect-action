# Spec Delta

## Purpose

> **Superseded (2026-12-14):** these requirements are folded into
> `waiting-on-reason-host-signals` as host-`waitingOn` scenarios. This delta
> is not archived separately.

Defines how extensions observe an agent process's starting, running and
idle-stopped states.

## ADDED Requirements

### Requirement: Agent process lifecycle
The extension SHALL observe agent process states as starting, running or
idle-stopped, and SHALL treat a starting process within its start window as
pending.

#### Scenario: Starting process
- **WHEN** an agent process is starting and has not yet completed its start window
- **THEN** the extension reports the session as pending rather than failed

#### Scenario: Idle-stopped subagent
- **WHEN** a subagent process stops after going idle
- **THEN** the parent session's wait resolves as finished
