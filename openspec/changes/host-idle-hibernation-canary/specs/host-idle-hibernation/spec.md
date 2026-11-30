# Spec Delta

## Purpose

Defines how extension wake sources hibernate and wake with an idle host session.

## ADDED Requirements

### Requirement: Hibernate with the host
The extension SHALL register wake sources as hibernation-aware sources so the
host may suspend background work while a session is idle.

#### Scenario: Idle session
- **WHEN** a session is idle beyond the configured threshold
- **THEN** the host may hibernate the session's background work

#### Scenario: Wake
- **WHEN** the host wakes a hibernated session
- **THEN** delivery resumes through the host wake without extension timers
