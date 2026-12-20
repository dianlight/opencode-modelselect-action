# Proposal

## Why

OpenCode 2.6.4 reports Claude Agent plan limits as quota errors with their reset time instead of retrying them (v2.5.1). When a plan limit is hit, the error should preserve the structured quota/reset details rather than dropping them into plain message text. Extensions need this structured information to surface helpful user messages about when the plan resets.

## What Changes

- On `provider.quota` errors, preserve Claude's structured usage-window rate-limit details (remaining tokens, reset time) instead of converting to plain message text.
- Expose quota reset information in the extension status surface so users see when their plan resets.
- Build on `claude-agent-plan-limit-reset-aware-failover` to add extension-visible quota details.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `provider.quota`: errors preserve structured usage-window details and reset time.
- `status-section-host-parity`: host status surface shows quota reset information.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, status surface.

## Out of Scope

- Changing plan limit behavior itself (handled by OpenCode 2.5.1+).
- Claude Agent subscription management.
