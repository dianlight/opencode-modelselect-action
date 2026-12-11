# Spec Delta

## Purpose

Defines one canonical quota payload for modelselect so Go allowances are rendered once from live meters or the plugin snapshot without conflicting token-budget explanations.

## ADDED Requirements

### Requirement: One canonical quota payload exists

The service SHALL build one quota payload from live Go meters when a host key is present and from the plugin snapshot otherwise, and all modelselect quota views SHALL read that payload.

#### Scenario: Live Go key is present

- **WHEN** the host supplies a Go credential and the live usage call succeeds
- **THEN** the quota payload uses the live Go meters
- **AND** the plugin snapshot is not used for the same meter

#### Scenario: Live call fails

- **WHEN** no key is present or the live usage call fails
- **THEN** the quota payload falls back to the plugin snapshot
- **AND** the result is marked as snapshot data

### Requirement: Shared-dollar allowance is explained once

The service SHALL render the Go allowance as shared monthly dollars from the canonical payload and SHALL NOT repeat a competing token-budget explanation in another row or tooltip.

#### Scenario: Budget row shows an allowance

- **WHEN** a quota view shows a Go monthly allowance
- **THEN** the same payload supplies the amount, bar and reset information
- **AND** one explanation states that the allowance is shared dollars

#### Scenario: Snapshot has no allowance

- **WHEN** neither live meters nor the snapshot carry a Go allowance
- **THEN** the view hides the allowance row rather than showing a token-budget substitute
