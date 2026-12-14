# Proposal

## Why

OpenCode 2.5.0 starts forks and reverts from the instruction state at their
boundary, so a revert keeps its prompt cache. The modelselect proxy captures
and restores the prompt-cache prefix itself, so its boundary handling must
agree with the host fork/revert points or a resumed turn can lose the cache
it expects.

## What Changes

- Align proxy prompt-cache capture/restore with host fork/revert boundary
  instruction state on OpenCode `>=2.5.0`.
- Keep the existing version-floored fallback below that floor.
- Add fork/revert scenarios proving the cached prefix survives resume.
- Update `docs/routing-flow.md` for the boundary rule.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode 2.5.1, carrying 2.5.0).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.5.0`.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `failover-prompt-cache-integrity`: prompt-cache capture/restore follows
  host fork/revert instruction-state boundaries.

## Impact

- `plugin/src/proxy.js`, `plugin/src/v2.js`, vendored core copies if shared,
  sim scenarios, `docs/routing-flow.md`.

## Out of Scope

- Changing cache TTL or warming policy.
- Changing fork/revert host behavior.
