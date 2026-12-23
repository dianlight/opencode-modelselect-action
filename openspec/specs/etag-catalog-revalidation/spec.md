# etag-catalog-revalidation Specification

## Purpose

Skip resending unchanged JSON catalog bodies using ETag conditional requests.

## Requirements

### Requirement: Minimum OpenCode version

The plugin SHALL rely on ETag/304 catalog responses only when the serving
OpenCode instance is version `2.6.4` or newer.

### Requirement: Conditional refresh

The plugin SHALL send conditional GET/HEAD requests for catalog JSON and MUST
reuse the cached body on a 304 response.

#### Scenario: Unchanged catalog

- **WHEN** the host returns 304 for a catalog request
- **THEN** the plugin reuses the cached catalog body

#### Scenario: Changed catalog

- **WHEN** the host returns 200 with a new ETag
- **THEN** the plugin refreshes the catalog body
