# Spec Delta

## Purpose

Defines how modelselect classifies Claude Agent plan-limit quota errors that carry a reset time so failover latches the exhausted ref for the correct window and does not retry it prematurely.

## ADDED Requirements

### Requirement: Plan-limit quota errors are classified as quota

When OpenCode reports a Claude Agent plan limit as a quota error, the plugin SHALL classify the failure as quota exhaustion and SHALL NOT classify it as refusal, invalid request, protocol mismatch, or generic transport failure.

#### Scenario: Plan-limit response includes reset time

- **WHEN** a routed candidate fails with a Claude Agent plan-limit quota error that includes a reset time or retry-after value
- **THEN** the failover decision is a quota/limit kind
- **AND** the decision carries a latch window derived from the reset hint
- **AND** the same ref is not retried before the latch expires

#### Scenario: Plan-limit response has no reset hint

- **WHEN** a routed candidate fails with a Claude Agent plan-limit quota error but no usable reset time is present
- **THEN** the failover decision is a quota/limit kind
- **AND** the latch uses the existing bounded fixed TTL fallback
- **AND** the failure is not retried as a generic transport error

### Requirement: Reset-aware latches are auditable without storing bodies

The plugin SHALL record reset-aware latch metadata in status/exclusion records without storing request or response bodies.

#### Scenario: Status records a reset-derived latch

- **WHEN** a plan-limit quota error produces a latch
- **THEN** the status/exclusion record includes the ref, classification kind, source, and reset/TTL metadata
- **AND** the record does not contain request or response body text
