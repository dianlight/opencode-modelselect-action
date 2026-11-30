# Spec Delta

## Purpose

Defines how plugin tools invoke other registered tools through `context.tool.call`.

## ADDED Requirements

### Requirement: Tool invocation through context
A plugin tool SHALL invoke another registered tool through `context.tool.call`,
preserving input validation, hooks and permission checks.

#### Scenario: Valid nested call
- **WHEN** a plugin tool calls a registered tool with valid input
- **THEN** validation, hooks and permission checks run for the nested call

#### Scenario: Invalid nested call
- **WHEN** a plugin tool calls a registered tool with invalid input
- **THEN** the call is rejected without executing the target tool
