# Proposal

## Why

OpenCode 2.5.1 finishes OpenAI structured refusals as a content-filter result,
so a blocked step no longer ends as ordinary text. The modelselect plugin still
infers refusals from response prose, including the "Additional refusal evidence
may be unavailable or omitted" note, which can retry a turn that actually
answered normally.

## What Changes

- Treat an explicit OpenCode content-filter finish or refusal result as the
  authoritative signal for the plugin's refusal classification.
- Gate the fallback by serving-server capability, not by whether one turn
  carries an explicit result: on OpenCode `>=2.5.1` (or any server exposing the
  explicit result) ordinary prose — including the "Additional refusal evidence
  may be unavailable or omitted" note — is never a refusal. Below that floor,
  and when the version is unknown, inferred classification stays as the
  compatibility fallback for failure classification only, never for a 2xx
  success body.
- Never require refusal evidence text: on explicit-capable servers an explicit
  content-filter finish classifies as refused even when additional refusal
  evidence is unavailable or omitted.
- Record the classification source in session status and keep refusals out of
  quota latches.
- Update `docs/routing-flow.md` for the refusal branch.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode `2.5.1`).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.5.1`.

## Capabilities

### New Capabilities

- `structured-refusal-classification`: how explicit content-filter results
  take precedence over inferred refusal signals.

### Modified Capabilities

- `fluid-virtual-failover`: the unified failover decision table gains an
  explicit content-filter input.

## Impact

- `core/failover.js`, `core/free-quota.js`, `plugin/src/proxy.js`,
  `plugin/src/v2.js`, vendored core copies, sim scenarios.
- Rebuilt plugin bundles if the shared core changes.

## Out of Scope

- Changing quota latch windows or fallback ranking.
- Changing refusal UI text.
- Removing compatibility with older OpenCode servers.
