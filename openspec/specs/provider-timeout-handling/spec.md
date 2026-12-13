# provider-timeout-handling Specification

## Purpose

Defines timeout handling for proxy upstream attempts and for quota and catalog fetches.

## Requirements

### Requirement: Proxy attempt timeout

A hung upstream candidate SHALL be abandoned at the proxy per-attempt timeout, with no extra local retry of that candidate, and the walk SHALL advance once to the next candidate.

#### Scenario: Timed out provider

- **WHEN** a provider request exceeds the per-attempt timeout
- **THEN** the attempt is aborted, no extra local retry of that candidate is scheduled, and the walk moves to the next candidate exactly once

#### Scenario: Slow provider

- **WHEN** a provider responds slowly but before the per-attempt timeout
- **THEN** the response is used normally

### Requirement: Quota and catalog fetch timeouts

Quota and catalog fetches SHALL use their local abort timeouts and fail soft on timeout; they SHALL NOT rely on a host provider timeout, which does not govern raw fetches.

#### Scenario: Limits fetch times out

- **WHEN** the local usage-limits fetch times out
- **THEN** the Zen fallback is tried, and if that also fails the previous snapshot (or null) is used without stalling the caller

#### Scenario: Slow fetch within the timeout

- **WHEN** a quota or catalog fetch responds slowly but before its abort timeout
- **THEN** the response is used normally

### Requirement: Structured data

Fingerprint parsing SHALL remain only where the host exposes no structured quota data.

#### Scenario: Structured quota

- **WHEN** the host exposes structured quota fields
- **THEN** no response-fingerprint sniffing is applied

#### Scenario: Unstructured failure

- **WHEN** the host exposes no structured quota fields and a real request fails with quota wording in the body
- **THEN** fingerprint classification in `freequota.js` / the shared core applies to that failed request (never as a synthetic probe)
