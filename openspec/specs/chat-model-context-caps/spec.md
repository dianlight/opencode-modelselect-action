# chat-model-context-caps Specification

## Purpose

Apply OpenCode's default context caps per model family to modelselect's budget
and context-limit handling.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL apply per-family context caps only when the serving OpenCode
instance is version `2.6.0` or newer.

### Requirement: Per-family caps

The plugin SHALL cap context windows per model family (Claude above 432k to
432k; GPT-6.1 Sol/Terra to 500k; older models to 272k) and MUST record the
applied cap.

#### Scenario: Oversized Claude model

- **WHEN** a Claude model advertises more than 432k context
- **THEN** the effective cap is 432k

#### Scenario: Older model

- **WHEN** an older model is selected
- **THEN** the effective cap is 272k
