# Design

## Context

See `proposal.md` for motivation. Two timeout surfaces are in scope. Proxy upstream attempts are owned by `plugin/src/proxy.js` (`UPSTREAM_ATTEMPT_TIMEOUT_MS`, forwarded from `plugin/src/v2.js` `proxyAttemptTimeoutMs`). Quota and catalog fetches are raw fetches owned by `plugin/src/shared/usage.js` (local limits and Zen fallback) and `plugin/src/shared/live-catalog.js`. Fingerprint classification for unstructured failures lives in `plugin/src/shared/freequota.js` and the shared core; latch TTLs in `core/free-quota.js` are retention windows and stay unchanged. The shipped code lives in the files listed under Impact in `proposal.md`; the service remains the only owner of file I/O and the panel talks to it through `panel/src/api.js`.

## Goals / Non-Goals

**Goals:**

- Rely on the proxy per-attempt timeout for upstream attempts: abandon a hung candidate, no extra local retry.
- Keep local abort timeouts authoritative for quota/catalog fetches, failing soft on timeout.
- Keep fingerprint classification only where the host exposes no structured quota data.

**Non-Goals:**

- Changing provider timeout configuration or the local timeout values.
- Changing failover ordering.
- Changing latch TTLs in `core/free-quota.js`.

## Decisions

- Proxy per-attempt timeout is authoritative for the upstream walk — alternatives: relying on the host provider timeout (rejected: it does not govern the proxy walk) or adding a local retry of a hung candidate (rejected: duplicates the aborted attempt).
- Local fetch abort timeouts are authoritative for quota/catalog fetches — alternatives: removing them in favour of the host timeout (rejected: raw fetches are not governed by it, and a hung endpoint would stall the fire-and-forget refresh) or shortening them (rejected: no evidence the current values conflict with anything).
- Structured quota data is parsed directly (`usage.js`); fingerprint classification remains only as a fallback for unstructured failed-request bodies, never as a synthetic probe.

## Risks / Trade-offs

- Removing local fetch timeouts would let a hung usage/catalog endpoint stall the refresh that callers invoke fire-and-forget.
- Retaining fingerprint fallback keeps a heuristic in play for unstructured failures; it is confined to real failed requests and never probes.
- Hosts below the declared floor (`>=2.8.1`) are unsupported.

## Migration Plan

Apply with the declared minimum version, add the sim scenarios listed in `tasks.md` (task 2.1 covers the usage-fetch timeout fallback; task 1.1 already covers the proxy attempt timeout), verify `npm run sim` passes, then archive the change.

## Open Questions

(none)
