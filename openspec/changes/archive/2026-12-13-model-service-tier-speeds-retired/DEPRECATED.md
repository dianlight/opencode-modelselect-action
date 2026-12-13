# Deprecated

Retired on 2026-12-13. Superseded by upstream removal, not by a canary-only
feature: OpenCode `2.4.6` removed the experimental `model_speeds` flag, `/speed`
and `/fast` commands, and the speed selector (bundled by OpenChamber `2.10.0`).

The retired spec text is preserved below for history.

---

# model-service-tier-speeds Specification

## Purpose
Defines service-tier speeds as remembered host state instead of separate model picker rows.

## Requirements

### Requirement: Remembered speeds
The picker SHALL use the host's remembered service-tier speeds for known tiers.

#### Scenario: Known tier
- **WHEN** a model has a remembered speed
- **THEN** the picker shows that speed without a suffixed model row

#### Scenario: Unknown tier
- **WHEN** no remembered speed exists
- **THEN** the canonical model is shown without an invented tier

### Requirement: No synthetic rows
The extension SHALL NOT create picker rows by appending `contributor`, `unlimited` or `free` suffixes to a canonical id.

#### Scenario: Suffixed config entry
- **WHEN** the config lists a suffixed variant
- **THEN** canonicalization strips it and no duplicate row is rendered
