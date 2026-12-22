# Spec Delta

## ADDED Requirements

### Requirement: Empty terminal stop is not a candidate failure

The plugin SHALL treat a terminal stop with empty content as a completed model
response rather than a failed candidate. It MUST NOT write a quota latch,
exclude the candidate from the episode, or advance the chain for that outcome.
Non-terminal streams, upstream error envelopes and refusals keep their existing
classification.

#### Scenario: Empty stop does not fail a candidate

- **WHEN** an upstream returns a terminal stop with no content
- **THEN** no exclusion or failed-ref record is written
- **AND** no candidate is marked failed for a later pick

#### Scenario: Truncated stream still fails

- **WHEN** a stream ends without a terminal event
- **THEN** the existing truncation failure path applies
- **AND** the response is not reported as a clean empty answer
