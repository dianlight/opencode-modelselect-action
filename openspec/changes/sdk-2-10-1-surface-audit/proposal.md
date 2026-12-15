# Proposal

## Why

OpenChamber stable `2.10.1` (released 2026-12-14, `@openchamber/sdk` `2.10.1`)
and OpenCode `2.5.1` (bundled since OpenChamber `2.10.0`) have graduated the
canary lines this repository adopted this cycle. The last surface audit
(`2026-12-06-sdk-2-9-surface-audit`) targeted OpenChamber `2.9.0` / OpenCode
`2.4.5`; the extension is still pinned to `@openchamber/sdk` `2.8.2` with
engine floor `>=2.8.2`.

The daily canary (`2.10.2-canary.20261215.58`, built from the stable `2.10.1`
commit) carries no additional SDK surface over stable, so this audit targets
the stable line only. The stable surface now carries the features adopted this
cycle (host model picker, Work Status `summary`, tool-card panel open, Project
Knowledge reads, session links, service request bytes) plus fixes that retire
extension-side workarounds.

## What Changes

- Audit the `@openchamber/sdk` `2.10.1` surface used by the extension and plugin
  against the declared `engines.openchamber` floor.
- Retire extension workarounds that the stable surface now provides natively.
- Update the `sdk-surface-parity` stable floor from `2.9.0` to `2.10.1`.
- Supersede `2026-12-06-sdk-2-9-surface-audit`, archived as outdated by this
  change; its spec delta never landed on the main specs and is carried here.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.10.1` (no canary-only surface required;
  canary `2.10.2-canary.20261215.58` is built from the stable `2.10.1` commit).
- Stable: OpenChamber `>=2.10.1` (released 2026-12-14).
- Minimum OpenCode: `>=2.5.1`, bundled or external.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `sdk-surface-parity`: the stable audited surface moves from `2.9.0` to `2.10.1`.

## Impact

- `openchamber-modelselect/package.json`, `plugin/` shared core.
- Extension README; `docs/routing-flow.md` where retired workarounds were part of
  the flow.
- Supersedes `2026-12-06-sdk-2-9-surface-audit`.

## Out of Scope

- Adopting canary-only features.
- Changing the model scoring or ranking pipeline.
- UI-only host changes with no extension or plugin surface.
