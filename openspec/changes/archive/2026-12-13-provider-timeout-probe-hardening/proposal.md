# Proposal

## Why

Two distinct timeout surfaces exist, and neither is governed by the host provider timeout. The proxy walk owns its per-attempt timeout (`UPSTREAM_ATTEMPT_TIMEOUT_MS`, 60s, in `plugin/src/proxy.js`, settable via `proxyAttemptTimeoutMs` in `plugin/src/v2.js`); the quota and catalog fetches are raw HTTP fetches with their own local abort timeouts (`LIMITS_TIMEOUT_MS` 2.5s and `ZEN_TIMEOUT_MS` 8s in `plugin/src/shared/usage.js`, `DEFAULT_TIMEOUT_MS` 2.5s in `plugin/src/shared/live-catalog.js`). Response-fingerprint classification lives in `plugin/src/shared/freequota.js` and the shared core — not in `usage.js`, which parses structured quota data — and latch TTLs in `core/free-quota.js` are retention windows, not retry TTLs.

## What Changes

- Proxy upstream attempts: rely on the per-attempt timeout; a hung candidate is abandoned with no extra local retry and the walk advances once.
- Quota/catalog fetches: keep the local abort timeouts as authoritative for these raw fetches; a timeout fails soft (fallback or previous snapshot), never stalls the caller.
- Keep fingerprint classification (`freequota.js` / shared core) only for unstructured failed-request bodies where the host exposes no structured quota data.

## Out of Scope

- Changing provider timeout configuration or the local timeout values.
- Changing failover ordering.
- Changing latch TTLs in `core/free-quota.js` (retention windows, not retry TTLs).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.1-canary.20261126.32`.
- Stable: OpenChamber `>=2.8.1`.

## Capabilities

### New Capabilities

- `provider-timeout-handling`: defines timeout handling for proxy upstream attempts and for quota and catalog fetches.

### Modified Capabilities

(none)

## Impact

- `plugin/src/proxy.js`
- `plugin/src/v2.js`
- `plugin/src/shared/usage.js`
- `plugin/src/shared/live-catalog.js`
- `plugin/src/shared/freequota.js` (fingerprint retention, unchanged behaviour)
