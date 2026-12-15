# Proposal

## Why

OpenChamber stable `2.9.0` (released 2026-12-05, `@openchamber/sdk` `2.9.0`) and
OpenCode `2.4.5` (released 2026-12-04) have graduated the canary lines this
repository adopted this cycle. The last surface audit
(`2026-12-01-sdk-2-8-1-surface-audit`) targeted OpenChamber `2.8.1` / OpenCode
`2.4.2` and explicitly asked for a fresh audit once newer stable lines landed.

The current stable surface now carries the canary features adopted this cycle
(provider account switching, context-meter effective limits, custom provider
prices, durable workflows, failover reasoning, MCP resilience, run defaults,
status push) plus fixes that retire extension-side workarounds.

## What Changes

- Audit the `@openchamber/sdk` `2.9.0` surface used by the extension and plugin
  against the declared `engines.openchamber` floor.
- Retire extension workarounds that the stable surface now provides natively.
- Update the `sdk-surface-parity` stable floor from `2.8.1` to `2.9.0`.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.0`.
- Stable: OpenChamber `>=2.9.0` (released 2026-12-05).

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `sdk-surface-parity`: the stable audited surface moves from `2.8.1` to `2.9.0`.

## Impact

- `openchamber-modelselect/package.json`, `plugin/` shared core.
- Extension README; `docs/routing-flow.md` where retired workarounds were part of
  the flow.

## Out of Scope

- Adopting canary-only features.
- Changing the model scoring or ranking pipeline.
