# Spec Delta

## Purpose

Defines how a modelselect tool card opens the extension panel with the task context of the pick it displays, without changing the card's read-only summary.

## ADDED Requirements

### Requirement: Card opens the modelselect panel

When the host provides `card.open`, the modelselect tool card SHALL expose an action that opens the extension's model view for the same project and carries the displayed task type and tier as context.

#### Scenario: User opens the panel from a pick card

- **WHEN** the user activates the panel action on a modelselect pick card
- **THEN** the host opens the modelselect extension panel
- **AND** the panel receives the card's task type and tier as context

#### Scenario: Panel action is unavailable

- **WHEN** the host does not provide `card.open`
- **THEN** the card stays readable without the panel action
- **AND** no fallback navigation replaces the host behavior

### Requirement: Card summary stays read-only

Opening the panel SHALL NOT change the pick, send a prompt, or persist a model override.

#### Scenario: Panel opens without side effects

- **WHEN** a tool card opens the extension panel
- **THEN** the stored pick is unchanged
- **AND** no override, anchor or session message is written
