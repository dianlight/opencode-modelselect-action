# Design

## Context

The proxy forwards rewritten JSON bodies to the selected upstream. OpenCode
2.5.1 tightened OpenAI-compatible behavior by sending only string `provider`
settings. A defensive guard in modelselect prevents request-shape regressions
when upstream payloads contain non-string provider metadata.

## Goals / Non-Goals

**Goals:**

- Ensure forwarded OpenAI-compatible requests never contain a non-string
  `provider` setting.
- Keep normalization narrowly scoped and observable in tests.

**Non-Goals:**

- Rewriting provider identity used by modelselect routing.
- Validating every upstream-specific field.

## Decisions

1. **Normalize at the last mutable body point.** Apply the guard in
   `plugin/src/proxy.js` after body parse/rewrite and before `JSON.stringify`/
   fetch. Alternative: sanitize in multiple callers. Rejected because proxy is
   the single forwarding choke point.
2. **Drop non-strings, preserve strings.** If `provider` is a string, keep it;
   if it is an object/array/number/boolean, remove it. Alternative: coerce
   objects to JSON strings. Rejected because invented values can misroute.
3. **No-op for absent field.** Requests without `provider` remain untouched.

## Risks / Trade-offs

- [A host expects object provider metadata] → only applied to OpenAI-compatible
  forwarding paths covered by the reported regression; string values preserved.
- [Duplicate body parse sites] → add one helper and call it from the rewrite
  path used by translated/passthrough forwarding.

## Migration Plan

Add helper + tests first, then wire proxy path. Rollback is removing the helper
call; no stored state.
