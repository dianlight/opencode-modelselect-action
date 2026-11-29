# Spec Delta

## Purpose

Defines the TUI plugin runtime surface and the alarm forwarding contract for extensions.

## ADDED Requirements

### Requirement: TUI plugin runtime registration
The host SHALL expose the `@opentui/core` / `@opentui/solid` 0.8.0 plugin runtime surface to extensions so a plugin can register TUI components.

#### Scenario: Register TUI plugin
- **WHEN** an extension registers a TUI plugin component
- **THEN** the host provides the runtime surface

### Requirement: Alarm forwarding
The host SHALL forward `opencode.alarm()` signals from the TUI workerd runtime to the extension alarm API.

#### Scenario: Alarm forwarded
- **WHEN** the TUI workerd runtime emits an alarm
- **THEN** the extension receives the forwarded alarm
