# Spec Delta

## Purpose

Declare modelselect's user-facing settings through the OpenChamber extension
manifest so the host renders and stores them, while OpenCode's own
configuration stays owned by the local service.

## ADDED Requirements

### Requirement: Declared settings schema

The extension SHALL declare its user-facing settings under
`contributes.settings` using supported field types (text, checkbox, dropdown)
and stable kebab-case keys.

#### Scenario: Host renders declared settings

- **WHEN** the extension manifest declares a text, checkbox or dropdown setting
- **THEN** the host renders the field in the extension settings card
- **AND** the extension reads its value through `readSettings()`

### Requirement: Settings apply without restart

The extension SHALL apply a changed setting on the next turn by subscribing
with `onSettings`, without requiring an extension restart.

#### Scenario: User changes a routing toggle

- **WHEN** the user changes a declared setting
- **THEN** `onSettings` delivers the new value
- **AND** the next turn uses it without a restart

### Requirement: Config ownership split

Values that describe OpenCode's own configuration SHALL keep being edited
through the local service `/config` endpoint; extension-owned values MUST move
to declared settings.

#### Scenario: Editing a model mapping

- **WHEN** the user edits a model mapping or provider entry
- **THEN** the panel writes it through the service
- **AND** extension-owned settings are not duplicated in that file
