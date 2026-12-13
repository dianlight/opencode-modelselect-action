# Tasks

## 1. Lifecycle / state (P7)

- [x] 1.1 Move `triedRefs` + helpers into the `setup` closure.
- [x] 1.2 Evict all session-keyed maps on session deleted/error events; clear all in `cleanup`.
- [x] 1.3 Consume `FREE_RETRY_TTL_MS` in the retry hook (stale arm dropped).
- [x] 1.4 Enforce `MAX_FAILOVER_ATTEMPTS` per episode; degraded exhaustion report on cap.
- [x] 1.5 Cleanup restores `switchModel`, disposes session-hook + transform registrations, sets `disposed` checked after awaits.
- [x] 1.6 Delete dead code: `tool.call` stub, `applied` map, unreachable duplicate branch.
- [x] 1.7 Fail-closed `http.request` stamping; align `rosettaPickUsable` catch with fail-open comment.

## 2. Mutex + stale catalog (P8)

- [x] 2.1 Mutex: only queue head takes; holder/generation verification on take; keep polling.
- [x] 2.2 Reload catalog/registry/catalog-index on TTL expiry.

## 3. Cross-contracts (v2 side)

- [x] 3.1 `getToken(providerID)` per-provider token resolution.
- [x] 3.2 Thread `token`/`providerID` through `currentAvailability` → `liveAvailability`.

## 4. Tests and sim

- [x] 4.1 Tests: stale arm not consumed + cap stops episode; second instance does not inherit `triedRefs`; session-delete evicts state; cleanup restores `switchModel` + disposed blocks post-await sync; mutex head-only/no-steal; stamp failure fails closed.
- [x] 4.2 One new sim scenario under `sim/scenarios/plugin/*lifecycle*`.
- [x] 4.3 Run `node --test test/plugin.test.js test/virtual.test.js` and `node --check src/v2.js`.
