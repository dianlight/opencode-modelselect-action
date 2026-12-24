# persistent-model-routing

## Requirements

### Requirement: Persistent model routing

The plugin SHALL select a persistent-capable concrete model when the resolved
virtual anchor supports the `Persistent` variant, and SHALL fail over to the
next candidate in the ranked chain when the current candidate does not support
it.

#### Scenario: Persistent variant available

- **GIVEN** the resolved anchor has a candidate supporting the `Persistent`
  variant
- **WHEN** a persistent session is requested
- **THEN** the plugin routes to that candidate and records `+persistent` in
  the status source marker

#### Scenario: Persistent variant unavailable

- **GIVEN** the current candidate does not support the `Persistent` variant
- **WHEN** routing is attempted
- **THEN** the plugin fails over to the next concrete model in the chain
  without aborting the request
