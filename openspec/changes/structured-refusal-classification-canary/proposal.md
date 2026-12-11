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
- Keep structural response sniffing only for older servers that do not expose
  the explicit result; never classify ordinary prose that discusses refusals.
- Record the classification source in session status and keep refusals out of
  quota latches.
- Update `docs/routing-flow.md` for the refusal branch.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Stable: none yet — no stable OpenChamber release carries OpenCode 2.5.1.
- Minimum OpenCode: `>=2.5.1`.

## Capabilities

### New Capabilities

- `structured-refusal-classification-canary`: how explicit content-filter results
  take precedence over inferred refusal signals. Canary-only until OpenCode 2.5.1
  ships in a stable OpenChamber release.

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
