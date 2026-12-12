# Proposal

## Why

OpenCode 2.5.1 only sends a string `provider` setting to OpenAI-compatible
hosts. Modelselect's proxy rewrites and forwards request bodies during virtual
routing/failover; if a non-string `provider` value survives normalization it
can trigger avoidable upstream 400s on OpenAI-compatible endpoints.

## What Changes

- Normalize outbound provider settings before forwarding: keep a string value,
  drop or omit non-string/object values.
- Apply the guard only to request-shape normalization; never alter model IDs,
  endpoint selection, auth headers, or message content.
- Add regression coverage for OpenAI-compatible chat/responses payloads carrying
  malformed `provider` settings.

## Minimum OpenCode version

- `>=2.5.1` (behavior alignment target; guard is safe on older hosts).

## Capabilities

### New Capabilities

- `proxy-request-normalization`: outbound provider-setting values are normalized
  for OpenAI-compatible hosts.

### Modified Capabilities

(none)

## Impact

- `plugin/src/proxy.js` (request body normalization/rewrite path).
- `plugin/src/v2.js` only if provider-setting shaping is duplicated there.
- Plugin tests/sim replay fixtures for malformed provider-setting payloads.
- `docs/routing-flow.md` only if request-rewrite evidence is documented there.

## Out of Scope

- Changing provider routing, endpoint maps, or model selection.
- Rewriting unrelated request fields.
- Adding new config knobs.
