# fluid-virtual-failover Specification

## Purpose
Define fluid failover behavior for `modelselect/auto-*` virtual-anchor sessions so
quota, rate-limit, protocol, catalog, and provider failures recover without
stranding the session or leaving anchor semantics degraded.

## Requirements

### Requirement: Anchor restore after successful fail-soft

The plugin SHALL restore a virtual-anchor session to its original
`modelselect/auto-*` anchor after a landed protocol fail-soft turn completes
successfully, at the next prompt boundary.

#### Scenario: Successful landed fail-soft turn

- **WHEN** a protocol mismatch causes a fail-soft landing on a concrete model
- **AND** that landed turn completes without a plugin-recorded failure
- **THEN** the next prompt restores the original virtual anchor before resolving
- **AND** the turn resolves through the normal virtual routing path

#### Scenario: Landed fail-soft turn fails

- **WHEN** a landed fail-soft concrete model fails before or during the next turn
- **THEN** the plugin restores the original virtual anchor
- **AND** re-resolves the chain from a clean failover episode for that turn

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

### Requirement: Same-model variant re-ranking on refresh

The resolver SHALL re-rank provider variants for the same canonical model when
quota or availability refresh changes eligibility, without session-sticky variant
pinning.

#### Scenario: Availability refresh changes preferred variant

- **WHEN** a previously selected variant becomes latched, unavailable, or less eligible
- **AND** another variant of the same canonical model is eligible after refresh
- **THEN** the resolver may select the other variant
- **AND** status records the selected variant and exclusion reasons

### Requirement: Status reflects every resolved pick change

The plugin SHALL write session status for every resolved pick change, including
inline request-guard re-resolves and fail-soft outcomes.

#### Scenario: Inline catalog-miss re-resolve

- **WHEN** `http.request` detects a catalog-miss and resolves a different pick
- **THEN** it writes updated status for the selected pick
- **AND** emits a deduped failover report when appropriate

### Requirement: Exhaust eligible chain before fallback

The plugin SHALL attempt every eligible chain candidate, applying the same
availability, latch, media, context, budget, provider, and protocol rules,
before selecting `fallbackModel` or reporting terminal exhaustion.

#### Scenario: Runtime failures across chain

- **WHEN** successive candidates fail with classified runtime errors
- **THEN** each failing ref is recorded with cause and excluded from re-pick in the episode
- **AND** the resolver continues through remaining eligible candidates in configured order
- **AND** `fallbackModel` is selected only when no eligible candidate remains

#### Scenario: Episode cap

- **WHEN** failover attempts reach the configured safety cap before chain exhaustion
- **THEN** the plugin reports degraded exhaustion with attempted/remaining counts
- **AND** does not silently select `fallbackModel` unless policy allows

### Requirement: Flow schema stays synchronized

Changes affecting this behavior SHALL update `docs/routing-flow.md` in the same
change with evidence-marked current and target flow schemas.

#### Scenario: Routing flow behavior changes

- **WHEN** failover, protocol handling, anchor restore, or ownership behavior changes
- **THEN** `docs/routing-flow.md` is updated in the same change
- **AND** OpenSpec artifacts/tasks reference the doc update

### Requirement: External concrete switch is reconciled before retry

When a rosetta auto-origin is active but the host session model is a concrete ref that modelselect did not land (the auto-origin records no matching concrete pick), the plugin SHALL reconcile before requesting another retry: it SHALL first attempt to restore `modelselect/auto-rosetta`; if that restore fails it SHALL persist the resolved next chain candidate as the session model with auto fail-soft provenance and SHALL NOT keep requesting retries on the unreconciled model.

#### Scenario: Anchor restored before retry

- **GIVEN** a session anchored on `modelselect/auto-rosetta` whose host model was switched to a concrete fallback outside modelselect
- **WHEN** a classified failure arms failover
- **THEN** the plugin switches the session back to `modelselect/auto-rosetta` and the retry is dispatched through the virtual proxy to the next chain candidate

#### Scenario: Concrete switch persisted when anchor restore fails

- **GIVEN** the same divergence on a host that rejects the anchor restore
- **WHEN** failover runs
- **THEN** the plugin switches once to the resolved next chain candidate, records it as auto fail-soft provenance (`concrete` and `pendingReturn`), and requests no further retries on the unreconciled model

#### Scenario: Report names only the dispatched pick

- **WHEN** a failover report is emitted
- **THEN** `using <ref>` appears only when that ref is the anchor-resolved pick or the persisted session model; otherwise the report lists the exclusions without a using clause

#### Scenario: Ordinary rosetta failover unchanged

- **GIVEN** a rosetta session that still owns its virtual anchor
- **WHEN** failover runs
- **THEN** the session stays virtual and no concrete model is persisted
