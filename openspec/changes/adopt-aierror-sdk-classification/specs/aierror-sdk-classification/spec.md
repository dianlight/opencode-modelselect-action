# aierror-sdk-classification Specification

## Purpose

Align modelselect failover classification with OpenCode v2.6.5 consolidated `AIError.*` error types.

## Requirements

### Requirement: AIError category mapping

When the serving SDK reports an `AIError.*` failure, the plugin SHALL classify it into the existing failover reason taxonomy before applying legacy string inference.

#### Scenario: Rate-limit AIError

- **WHEN** a candidate fails with an `AIError` rate-limit category
- **THEN** the plugin classifies the failure as rate-limited
- **AND** failover advances per existing rate-limit rules
- **AND** no quota latch is written unless the error also proves quota exhaustion

#### Scenario: Refusal AIError

- **WHEN** a candidate fails with an `AIError` content-filter/refusal category
- **THEN** the plugin classifies the failure as `refusal`
- **AND** no quota latch is written

### Requirement: Legacy fallback

The plugin MUST preserve existing classification for older/unknown error shapes.

#### Scenario: Unknown error shape

- **WHEN** an error does not carry a recognized `AIError` category
- **THEN** existing string/structured inference applies unchanged
