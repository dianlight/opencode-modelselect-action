# structured-refusal-classification Specification

## Purpose

Defines how the modelselect plugin classifies explicit content-filter results from OpenCode so a blocked model request is retried without misclassifying ordinary prose.

## Requirements

### Requirement: Explicit content-filter result is authoritative

When the serving OpenCode reports an explicit content-filter finish or refusal result, the plugin SHALL classify the candidate as refused before any free-quota, paid-limit or invalid-request classification, and SHALL NOT write a quota latch for that ref.

#### Scenario: OpenCode marks the step as content-filtered

- **WHEN** an OpenCode 2.5.1 or later response carries an explicit content-filter finish for a routed candidate
- **THEN** the plugin classifies the candidate as `refusal`
- **AND** failover may re-resolve to another eligible candidate
- **AND** no quota latch is written for the refused ref

#### Scenario: Explicit finish with omitted evidence

- **WHEN** an OpenCode 2.5.1 or later response carries an explicit content-filter finish but no refusal evidence text (evidence unavailable or omitted)
- **THEN** the plugin still classifies the candidate as `refusal`
- **AND** failover may re-resolve to another eligible candidate
- **AND** no quota latch is written for the refused ref

#### Scenario: Explicit finish beats paid-limit wording

- **WHEN** an explicit content-filter finish arrives together with paid-limit or quota wording in the same failure
- **THEN** the plugin classifies the candidate as `refusal`, not paid-limit
- **AND** no free-quota or paid-limit latch is written for the refused ref

#### Scenario: Successful answer discusses refusal

- **WHEN** a model on an explicit-capable server (OpenCode 2.5.1 or later) returns ordinary text that mentions refusal evidence but has no explicit content-filter result
- **THEN** the plugin does not classify the turn as a refusal
- **AND** the answer is kept as the model answer

#### Scenario: Older server inferred refusal

- **WHEN** a server below OpenCode 2.5.1, or with unknown version, reports a refusal through the compatibility indicators and no explicit result is available
- **THEN** the plugin classifies the candidate as `refusal` from the inferred source
- **AND** failover may re-resolve to another eligible candidate
- **AND** no quota latch is written for the refused ref

### Requirement: Refusal classification source is recorded

The plugin SHALL record whether a refusal came from an explicit OpenCode result or from compatibility inference in the session status without storing response bodies.

#### Scenario: Status records an explicit refusal

- **WHEN** an explicit content-filter result drives a failover
- **THEN** the status file records `cause: refusal` and the source as explicit
- **AND** no request or response body is stored in status

#### Scenario: Status records an inferred refusal

- **WHEN** compatibility inference on an older or unknown-version server drives a failover
- **THEN** the status file records `cause: refusal` and the source as inferred
- **AND** no request or response body is stored in status
