# Proposal

## Why

OpenCode 2.5.1 reports Claude Agent plan limits as quota errors with a reset
time and stops retrying the same model. Modelselect currently classifies quota
from status/body fingerprints and applies fixed local TTLs (`FREE_QUOTA_TTL_MS`,
`FREE_RATE_LIMIT_TTL_MS`, shared 429 backoff). A Claude Agent plan-limit
response can therefore be misread as a generic retryable failure, or latched
for the wrong window, causing retry thrash or an unnecessary 12h exclusion.

## What Changes

- Classify Claude Agent plan-limit quota errors as an explicit quota signal
  (never refusal, never invalid-request, never generic transport failure).
- Parse a provider-supplied reset time / retry-after window when present and
  use it to bound the quota latch; fall back to the existing fixed TTL only
  when no reset hint is present.
- Record the reset-aware latch reason in status/exclusion logs without storing
  response bodies.
- Keep failover moving to the next eligible candidate after the latch is
  written; do not loop on the same exhausted ref.

## Minimum OpenChamber SDK version

- Stable: OpenChamber `>=2.10.0` (bundles OpenCode `2.5.1`).
- Canary floor (original): `@openchamber/sdk` `2.9.2-canary.20261210.53`.
- Minimum OpenCode: `>=2.5.1`.

## Capabilities

### New Capabilities

- `quota-reset-failover`: plan-limit quota errors with reset time drive bounded
  quota latching and deterministic failover.

### Modified Capabilities

- `fluid-virtual-failover`: the failover decision table accepts a reset-aware
  quota window from explicit plan-limit signals.

## Impact

- `core/free-quota.js`, `core/failover.js`, vendored copies under
  `github-action/src/shared/core/` and `plugin/src/shared/core/`.
- `plugin/src/proxy.js`, `plugin/src/v2.js` (classification, latch TTL,
  status/exclusion fields).
- `docs/routing-flow.md` (quota/reset branch evidence).
- Sim fixtures/scenarios for plan-limit quota with reset and no-reset fallback.

## Out of Scope

- Changing model ranking, task-type routing, or subscription gating.
- Persisting provider secrets or raw quota response bodies.
- Changing the OpenChamber extension quota UI beyond existing status fields.
