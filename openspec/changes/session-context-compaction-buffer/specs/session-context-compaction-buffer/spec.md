# session-context-compaction-buffer

## Requirements

### Requirement: Per-model compaction buffer

The extension SHALL apply a compaction buffer percentage to the selected model's
context window when the window size is known from the registry.

#### Scenario: Buffer applied

- **GIVEN** the selected model has a known context window size
- **WHEN** a session is started
- **THEN** the compaction buffer is applied as a percentage of that window

#### Scenario: Unknown window size

- **GIVEN** the selected model's context window size is unknown
- **WHEN** a session is started
- **THEN** no buffer is applied and the default behavior is used
