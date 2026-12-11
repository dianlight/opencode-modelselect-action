# Spec Delta

## Purpose

Defines how the modelselect service reads and answers computable agent forms through OpenCode's native session form surface instead of inferred event payloads.

## ADDED Requirements

### Requirement: Authoritative form schema is read before answering

On OpenCode servers that provide `session.form`, the service SHALL read the current form schema before answering and SHALL answer only fields that the authoritative schema and the service's known values prove computable.

#### Scenario: Renamed field key

- **WHEN** a form uses a field key not in the legacy key map but its type and options make the value computable
- **THEN** the service reads the authoritative schema through `session.form`
- **AND** it answers from the schema rather than the normalized event field name

#### Scenario: Conditional field is not asked

- **WHEN** an authoritative form condition depends on a value the service did not compute
- **THEN** the service leaves that field unanswered
- **AND** it does not invent a wake reason or fill a default silently

### Requirement: One-shot answer policy is preserved

The native form surface SHALL remain subject to the same default-off form switch, one-shot answer rule and no-page policy as the event-derived path.

#### Scenario: Form switch is off

- **WHEN** the form switch is off and an agent asks a form
- **THEN** the service does not answer it through `session.form`

#### Scenario: Page question

- **WHEN** the agent asks a page rather than a form
- **THEN** the service does not answer it through `session.form`
- **AND** it keeps the existing send-to-session behavior
