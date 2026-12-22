# Spec Delta

## ADDED Requirements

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
