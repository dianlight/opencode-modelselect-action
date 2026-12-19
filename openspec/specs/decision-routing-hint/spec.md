# decision-routing-hint Specification

## Purpose
Defines an optional, bounded decision-classifier hint for ambiguous task-type routing that never overrides explicit routing choices and fails soft when unavailable.

## Requirements

### Requirement: Decision hint is bounded and optional

The system SHALL consult a decision classifier only when the capability is available, the feature is enabled, and no explicit or confident local task-type selection already exists.

#### Scenario: Classifier unavailable

- **WHEN** the OpenCode decision/classify capability is unavailable or the feature flag is disabled
- **THEN** task-type resolution uses the existing local path
- **AND** no classifier request is required

#### Scenario: Valid classifier hint resolves ambiguity

- **WHEN** local routing is ambiguous and the classifier returns a known task-type id within the timeout
- **THEN** the system uses that task type as a routing hint
- **AND** the selected task type is one of the configured task types

### Requirement: Explicit routing wins over classifier hints

The system SHALL ignore classifier output when an explicit routing choice is present.

#### Scenario: Explicit task type is provided

- **WHEN** a request or agent-task-map supplies an explicit task type
- **THEN** the system uses the explicit task type
- **AND** any classifier hint is ignored

#### Scenario: Invalid classifier output

- **WHEN** the classifier returns an unknown label, malformed payload, or times out
- **THEN** the system falls back to the existing local routing result
- **AND** routing does not fail
