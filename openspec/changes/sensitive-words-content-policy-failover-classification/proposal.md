# Proposal

## Why

OpenCode 2.4.4 and 2.4.6 classify `sensitive_words_detected` as a
content-policy error. Modelselect's inferred refusal detection
(`REFUSAL_RE` in `core/free-quota.js`) matches `content_filter`,
`content_policy` and structural `refusal` tokens, but not
`sensitive_words_detected`. On explicit-capable servers (OpenCode `>=2.5.1`)
the explicit content-filter result is already authoritative; below that floor,
or when the serving version is unknown, this signal can be misclassified as a
transport or quota failure instead of a refusal.

## What Changes

- Add `sensitive_words_detected` (and any equivalent provider content-policy
  token the serving OpenCode surfaces) to the inferred refusal detection used
  only on non-explicit-capable paths: OpenCode below `2.5.1`, or unknown version.
- Keep explicit-result precedence unchanged on OpenCode `>=2.5.1`: prose never
  counts as a refusal there, and an explicit finish needs no evidence text.
- Record the inferred refusal source in session status, as for other inferred
  refusals; never store response bodies.
- Write no quota latch for a `sensitive_words_detected` refusal; failover may
  re-resolve to another eligible candidate.
- Update `docs/routing-flow.md` for the inferred-refusal branch.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.10.1` (no canary-only surface required).
- Stable: OpenChamber `>=2.10.1` (bundles OpenCode `2.5.1`).
- Minimum OpenCode: `>=2.4.4` for the signal; fallback-safe below it.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `structured-refusal-classification`: the inferred fallback on
  non-explicit-capable servers gains the `sensitive_words_detected` token.
- `fluid-virtual-failover`: the unified failover decision table gains this
  inferred content-policy input.

## Impact

- `core/free-quota.js`, `core/failover.js`, vendored core copies,
  `plugin/src/proxy.js`, `plugin/src/v2.js`, sim scenarios.
- `docs/routing-flow.md`.
- Extends `structured-refusal-classification`; does not supersede it.

## Out of Scope

- Changing explicit-result precedence on OpenCode `>=2.5.1`.
- Changing quota latch windows or fallback ranking.
- Matching ordinary prose that merely discusses sensitive words.
