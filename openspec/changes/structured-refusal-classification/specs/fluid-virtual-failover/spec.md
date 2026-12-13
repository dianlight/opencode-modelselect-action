# Spec Delta

## MODIFIED Requirements

### Requirement: Unified failover decision table

The plugin SHALL classify failover inputs through one shared decision table that
returns kind, latch policy, retry, availability refresh, re-resolve, report, and
terminal outcome. On OpenCode servers that expose an explicit content-filter
result (2.5.1 or later), that result SHALL be the authoritative refusal input,
checked before free-quota, paid-limit and invalid-request classification and
before any prose-based classification; the prose/structural compatibility
fallback SHALL run only below that floor or when the version is unknown, and
never on a 2xx success body.

#### Scenario: Catalog miss

- **WHEN** a selected ref is missing from runtime inventory or returned as model-not-found
- **THEN** the decision is `catalog-miss`
- **AND** the plugin does not write a quota latch
- **AND** it refreshes availability as needed and re-resolves past the missing ref

#### Scenario: Paid limit

- **WHEN** a paid or external ref fails with a paid-limit/rate/quota signal
- **THEN** the decision applies the configured paid-limit latch policy
- **AND** failover may retry/re-resolve within attempt and TTL bounds

#### Scenario: Explicit content-filter result

- **WHEN** the serving OpenCode reports an explicit content-filter finish or refusal result
- **THEN** the decision is `refusal` with no latch
- **AND** the plugin re-resolves past the refused candidate without treating the turn as quota exhaustion

#### Scenario: Explicit content-filter beats paid-limit wording

- **WHEN** an explicit content-filter finish arrives together with paid-limit or quota wording, or with refusal evidence unavailable or omitted
- **THEN** the decision is `refusal` with no latch
- **AND** the plugin re-resolves past the refused candidate without treating the turn as quota exhaustion
