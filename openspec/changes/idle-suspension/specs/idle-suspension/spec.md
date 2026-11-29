# Spec Delta

## Purpose

Defines how a host suspends background work for an idle session and how queued delivery waits on suspension.

## ADDED Requirements

### Requirement: Idle session suspends background work
The host SHALL suspend background work for a session that has been idle beyond the configured threshold.

#### Scenario: Idle beyond threshold
- **WHEN** a session has had no activity for longer than the idle threshold
- **THEN** the host suspends the session's background work

#### Scenario: Active within threshold
- **WHEN** a session has activity within the idle threshold
- **THEN** the host keeps the session's background work running

### Requirement: Queued delivery waits on suspension
The host SHALL hold delivery and wait checks for a session whose background work is suspended until the session resumes.

#### Scenario: Queued message on suspended session
- **WHEN** a message is queued for a session whose background work is suspended
- **THEN** the delivery holds until the session resumes

#### Scenario: Wake resumes session
- **WHEN** the host wakes a session from suspension
- **THEN** queued delivery resumes for that session
