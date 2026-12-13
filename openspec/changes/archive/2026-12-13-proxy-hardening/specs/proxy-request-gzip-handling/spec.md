# proxy-request-gzip-handling Specification

## Purpose

Define gzip-aware request-body handling in the modelselect proxy for bundled
and external OpenCode servers.

## ADDED Requirements

### Requirement: Gzip request bodies

The proxy SHALL decode `Content-Encoding: gzip` (or `x-gzip`) request bodies
whenever the header is present, for bundled and external OpenCode servers
alike. It carries no OpenCode-version gate: an older server never sends gzip,
so the path is inert for it.

#### Scenario: Gzip body from any server

- **WHEN** a model request arrives with `Content-Encoding: gzip`
- **THEN** the proxy decodes the body before inspection or rewriting

#### Scenario: No content encoding

- **WHEN** a request arrives without `Content-Encoding`
- **THEN** the existing body handling path is unchanged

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

#### Scenario: Gzipped request forwarded upstream

- **WHEN** the incoming request body arrived gzipped
- **THEN** the proxy forwards the (rewritten) body re-encoded as gzip
- **AND** `content-encoding: gzip` and a `content-length` recomputed from
  exactly those bytes describe the forwarded body

#### Scenario: Plain request forwarded upstream

- **WHEN** the incoming request body arrived without content encoding
- **THEN** the proxy forwards it without adding a `Content-Encoding` header

### Requirement: Unsupported encoding is explicit

A request body with a `Content-Encoding` the proxy cannot decode (anything
other than a single `gzip`/`x-gzip` token, ignoring `identity`) MUST be
rejected terminally; the proxy MUST NOT forward bytes it cannot inspect or
rewrite.

#### Scenario: Brotli or deflate body

- **WHEN** a model request arrives with `Content-Encoding: br` (or `deflate`)
- **THEN** the proxy answers 400 `modelselect_request_encoding`
- **AND** no upstream candidate receives the body

### Requirement: Decode failure is explicit

A body that cannot be decoded MUST be rejected terminally with an explicit
error; the proxy MUST NOT send a corrupted body upstream. Decode failure is
not a failover input: the model identity lives inside the undecodable bytes,
so no candidate can fix it.

#### Scenario: Invalid gzip body

- **WHEN** decoding fails for an incoming request
- **THEN** the proxy answers 400 `modelselect_request_decode` with the cause
- **AND** no upstream candidate receives the body

#### Scenario: Decompression bomb

- **WHEN** the decoded body would exceed the request byte limit
- **THEN** decoding is aborted and rejected like any other decode failure

### Requirement: Flow schema stays synchronized

This behavior SHALL be documented in `docs/routing-flow.md` with current and
target flow schemas; see that document for plugin/extension ownership and
failover behavior.

#### Scenario: Body handling changes

- **WHEN** proxy body decoding, forwarding, or failure handling changes
- **THEN** `docs/routing-flow.md` is updated in the same change
