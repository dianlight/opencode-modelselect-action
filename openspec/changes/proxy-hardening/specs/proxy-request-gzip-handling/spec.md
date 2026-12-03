# proxy-request-gzip-handling Specification

## Purpose

Define gzip-aware request-body handling in the modelselect proxy for bundled
and external OpenCode servers.

## ADDED Requirements

### Requirement: Minimum OpenCode version for gzip bodies

The proxy SHALL apply gzip body handling when the serving OpenCode instance is
`2.4.3` or newer, whether bundled by the extension or started externally.

#### Scenario: Bundled OpenCode sends a gzip body

- **WHEN** OpenCode `2.4.3` or newer sends a model request with
  `Content-Encoding: gzip`
- **THEN** the proxy decodes the body before inspection or rewriting

#### Scenario: External OpenCode below the floor

- **WHEN** an external OpenCode server older than `2.4.3` is in use
- **THEN** the proxy keeps the existing body handling path

### Requirement: Decode before failover rewriting

The proxy MUST decode compressed request bodies before any failover rewrite,
candidate re-resolution, or upstream forwarding decision.

#### Scenario: Compressed body with failover rewrite

- **WHEN** a gzip-encoded request triggers a failover rewrite
- **THEN** the rewrite is applied to decoded content
- **AND** no partially decoded body reaches an upstream model

### Requirement: Forwarding preserves encoding contract

When forwarding a request upstream, the proxy MUST preserve the encoding
contract expected by that upstream and MUST NOT silently drop or duplicate the
`Content-Encoding` header.

#### Scenario: Upstream expects gzip

- **WHEN** the selected upstream requires gzip-encoded request bodies
- **THEN** the proxy forwards an encoded body with matching headers

### Requirement: Decode failure is explicit

A body that cannot be decoded MUST be classified as a failover input; the
proxy MUST NOT send a corrupted body upstream.

#### Scenario: Invalid gzip body

- **WHEN** decoding fails for a selected candidate
- **THEN** the failure is recorded with cause
- **AND** failover continues through eligible candidates or ends explicitly

### Requirement: Flow schema stays synchronized

This behavior SHALL be documented in `docs/routing-flow.md` with current and
target flow schemas; see that document for plugin/extension ownership and
failover behavior.

#### Scenario: Body handling changes

- **WHEN** proxy body decoding, forwarding, or failure handling changes
- **THEN** `docs/routing-flow.md` is updated in the same change
