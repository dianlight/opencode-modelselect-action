# Spec Delta

## Purpose

Define the deprecation and removal contract for `modelselect/auto-free-first` and `modelselect/auto-go-first` virtual anchors, including what must remain selectable, what warnings must fire, and what must be cleaned up on removal.

## ADDED Requirements

### Requirement: Deprecated anchors remain selectable during migration

The system SHALL keep `auto-free-first` and `auto-go-first` selectable in the model picker during the deprecation period so existing sessions and users are not broken.

#### Scenario: Deprecated anchor still available

- **WHEN** a user opens the model picker
- **THEN** `auto-free-first` and `auto-go-first` appear as selectable options

### Requirement: Deprecation warning emitted on use

The system SHALL emit a deprecation warning when a session routes through `auto-free-first` or `auto-go-first`, so users are informed they should migrate to `auto-rosetta` or a specialized anchor.

#### Scenario: Warning on session anchor selection

- **WHEN** a session is anchored to `auto-free-first` or `auto-go-first`
- **THEN** a deprecation warning is logged and surfaced in status/diagnostics

### Requirement: Documentation marks anchors as deprecated

The system SHALL mark `auto-free-first` and `auto-go-first` as deprecated in all user-facing documentation and labels, including the plugin README, routing-flow doc, and OpenChamber extension docs.

#### Scenario: Docs reflect deprecation

- **WHEN** a user reads the plugin README or routing-flow documentation
- **THEN** `auto-free-first` and `auto-go-first` are labeled as deprecated with migration guidance

### Requirement: Removal cleans up all references

The system SHALL remove `auto-free-first` and `auto-go-first` from the virtual model registry, preference pinning logic, tests, sim scenarios, and documentation once the deprecation period ends.

#### Scenario: Clean removal

- **WHEN** the removal change is applied
- **THEN** no code, config, test, or doc references remain for either anchor
