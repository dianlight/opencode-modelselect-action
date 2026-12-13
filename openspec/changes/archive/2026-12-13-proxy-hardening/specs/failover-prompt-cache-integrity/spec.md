# failover-prompt-cache-integrity Specification

## Purpose

Keep the GPT-6.2 cacheable system-prompt prefix stable across modelselect
failover, for bundled and external OpenCode servers.

## ADDED Requirements

### Requirement: Minimum OpenCode version for Responses caching

The plugin SHALL apply cache-prefix preservation when the serving OpenCode
instance is `2.3.2` or newer, whether bundled by the extension or started
externally.

#### Scenario: GPT-6.2 Responses route on a supported server

- **WHEN** OpenCode `2.3.2` or newer sends a GPT-6.2 Responses request
- **THEN** the leading developer message is treated as the cacheable prefix

#### Scenario: Older OpenCode server

- **WHEN** an OpenCode server older than `2.3.2` is in use
- **THEN** existing prompt handling remains unchanged

### Requirement: Cache prefix survives failover

When a failed candidate is excluded and a replacement is re-resolved, the
plugin MUST preserve the leading developer message and cacheable prefix
byte-stable.

#### Scenario: Re-resolve after a failed candidate

- **WHEN** a GPT-6.2 Responses request fails on a selected candidate
- **AND** another eligible candidate is selected
- **THEN** the cacheable prefix is unchanged, byte-identical to the failed
  attempt
- **AND** the replacement request reuses the cached prefix from the second step

#### Scenario: Landed fail-soft turn restores the anchor

- **WHEN** a landed fail-soft turn completes and the next prompt restores the
  virtual anchor
- **THEN** the cacheable prefix remains stable across the restore

### Requirement: Unpreservable prefix is explicit

When a required rewrite would change the cacheable prefix, the plugin MUST
classify it as a failover input and MUST NOT silently discard the prefix.

#### Scenario: Rewrite would change the prefix

- **WHEN** a candidate rewrite (model re-resolution or protocol translation)
  would change the cacheable prefix
- **THEN** the captured prefix is restored into the candidate body (the
  Responses item itself on passthrough, the target protocol's leading
  developer/system slot after translation)
- **AND** the restored prefix text matches the captured prefix exactly

#### Scenario: Prefix cannot be preserved

- **WHEN** no target shape can carry the captured prefix
- **THEN** the candidate is excluded with an explicit reason
- **AND** failover continues through remaining eligible candidates

#### Scenario: No eligible candidate remains

- **WHEN** every remaining candidate requires a prefix-changing rewrite
- **THEN** the plugin reports terminal exhaustion with the exclusion reasons
- **AND** does not silently send an altered prefix upstream

### Requirement: Flow schema stays synchronized

This behavior SHALL be documented in `docs/routing-flow.md` with current and
target flow schemas; see that document for plugin/extension ownership and
failover behavior.

#### Scenario: Failover cache behavior changes

- **WHEN** cache-prefix handling, re-resolve, or fail-soft restore changes
- **THEN** `docs/routing-flow.md` is updated in the same change
