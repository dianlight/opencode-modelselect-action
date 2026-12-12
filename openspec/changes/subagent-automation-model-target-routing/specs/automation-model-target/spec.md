# Spec Delta

## Purpose

Defines how modelselect-resolved model picks are rendered as OpenCode subagent automation model targets while preserving explicit-target and virtual-routing semantics.

## ADDED Requirements

### Requirement: Resolved picks render as valid automation model targets

The system SHALL render a resolved model reference as `providerID/modelID` or `providerID/modelID#variant` for OpenCode automation `model` fields.

#### Scenario: Concrete model ref is rendered

- **WHEN** modelselect resolves a task to a concrete provider/model ref
- **THEN** the rendered automation target is `providerID/modelID`
- **AND** a variant is appended only when the resolved ref includes one

#### Scenario: Virtual anchor is rendered

- **WHEN** modelselect resolves a task to a modelselect virtual anchor
- **THEN** the rendered automation target uses the virtual `providerID/modelID`
- **AND** runtime routing/failover behavior remains owned by modelselect

### Requirement: Explicit automation targets keep precedence

The system SHALL preserve an explicit automation `model` target for that automation run.

#### Scenario: Automation sets an explicit target

- **WHEN** an OpenCode automation specifies a `model` target
- **THEN** that target is used for the automation run
- **AND** modelselect does not replace it with the parent session model

#### Scenario: Explicit target is a modelselect virtual ref

- **WHEN** an explicit automation target is a modelselect virtual model ref
- **THEN** modelselect resolves and failsover the target using normal routing rules
- **AND** the target is not treated as a static concrete provider dispatch
