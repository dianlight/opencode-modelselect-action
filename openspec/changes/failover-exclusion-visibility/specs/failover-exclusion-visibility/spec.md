# Spec Delta

## Purpose

Defines the observable evidence a modelselect failover episode exposes so a degraded pick explains which candidates were excluded and why.

## ADDED Requirements

### Requirement: Episode summary is recorded

The plugin SHALL record one structured summary per failover episode containing excluded refs and reasons, the used ref, and the number of eligible refs not tried within the configured cap.

#### Scenario: Multiple exclusions before a fallback

- **WHEN** candidates fail with `paid-limit`, `unavailable` and `invalid-request` before a usable ref is selected
- **THEN** the summary lists each excluded ref once with its reason
- **AND** the used ref and not-tried count are recorded

#### Scenario: Repeated ref in one episode

- **WHEN** the same ref fails more than once in one episode
- **THEN** the summary keeps one exclusion entry for that ref
- **AND** later reasons for the same ref are merged into the entry

### Requirement: Summary is surfaced without new rows

The extension SHALL surface the recorded summary in the session action and the existing status tooltip without adding a new Work Status row or exceeding the SDK row cap.

#### Scenario: Session action reads a degraded pick

- **WHEN** a session has a recorded failover summary
- **THEN** the session action shows exclusions, used ref and not-tried count
- **AND** the status section stays within its existing row budget

#### Scenario: No failover summary

- **WHEN** a pick completed without failover
- **THEN** neither the session action nor the status tooltip shows exclusion text
