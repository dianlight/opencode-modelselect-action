# Spec Delta

## Purpose

Defines how Project Knowledge plans and todos can act as read-only routing hints for modelselect task-type detection on hosts that expose them.

## ADDED Requirements

### Requirement: Project Knowledge is a routing hint

When the host exposes the current project's plan and todo text, the plugin SHALL use it only as a hint for task-type detection and SHALL keep explicit user configuration and the agent-task map authoritative.

#### Scenario: Plan names a task type

- **WHEN** the active plan names a task type and no user override conflicts
- **THEN** the plugin may use that task type for the next pick
- **AND** the pick records the hint source as Project Knowledge

#### Scenario: User mapping conflicts

- **WHEN** an agent-task map or explicit task setting names a different task type
- **THEN** the user mapping wins
- **AND** the plan text does not change the task type

### Requirement: Knowledge text is not persisted by modelselect

The plugin SHALL NOT copy plan or todo text into modelselect caches, status files or reports.

#### Scenario: Routing hint is recorded

- **WHEN** a plan provides a routing hint
- **THEN** only the derived task type and hint source are stored
- **AND** the original plan or todo text is not stored by modelselect
