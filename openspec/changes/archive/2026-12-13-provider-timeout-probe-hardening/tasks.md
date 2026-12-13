# Tasks

## 1. Proxy attempt timeout

- [x] 1.1 Add a sim scenario with a provider timeout and verify no extra local retry is scheduled (`sim/scenarios/plugin/proxy-attempt-timeout-no-retry.cjs`)

## 2. Usage fetches and parsing

- [x] 2.1 Add a sim scenario for the usage-fetch timeout fallback (limits fetch times out → Zen fallback / previous snapshot, fail-open) and verify no hang and no retry beyond the fallback
- [x] 2.2 Verify structured quota data bypasses fingerprint sniffing in `plugin/src/shared/usage.js`, and fingerprint classification is retained in `plugin/src/shared/freequota.js` / shared core for unstructured failures only

## 3. Documentation

- [x] 3.1 Document both timeout surfaces in the extension README, state that latch TTLs in `core/free-quota.js` are unchanged, and verify the `>=2.8.1` floor
