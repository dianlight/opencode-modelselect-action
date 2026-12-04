# Tasks

## 1. SDK and manifest baseline

- [ ] 1.1 Bump `@openchamber/sdk` in `openchamber-modelselect/package.json` and root to `2.8.3-canary.20261204.47`, raise `engines.openchamber`, add `contributes.providerAccounts`, and verify `bun run check` validates the manifest on new and old hosts.
- [ ] 1.2 Add a sim scenario for a host without `providerAccounts` and verify no account calls are attempted and quota rows stay unchanged.

## 2. Account listing and display

- [ ] 2.1 Add a service-side account client over `providerAccounts.list` that caches only `id`, `label`, `plan`, and `active` on the existing `quota-probe` schedule, and verify no key or token reaches the view model.
- [ ] 2.2 Show the active account label and plan beside the matching quota row and work-status row, with a stable fallback when a provider has no accounts, and verify panel view tests cover both.

## 3. Conditional activation

- [ ] 3.1 Implement guarded activation with `expectedActiveAccountId` taken from the last read, and verify a `stale` result refreshes the list without a second write.
- [ ] 3.2 Add a sim scenario where host limit failover changes the account between read and activation, and verify the extension observes `stale` and does not retry.

## 4. Free-to-paid transition

- [ ] 4.1 Route the free-quota-exhausted to paid-variant transition through the same account decision as a single sequence, and verify failover still lands on the paid variant when no switch is possible.
- [ ] 4.2 Add `account-switch` / `account-switch-stale` to the shared failover decision table and vendored core, and verify status and chain reports show them without persisting a pick.

## 5. Documentation and verification

- [ ] 5.1 Update `docs/routing-flow.md`, `openchamber-modelselect/README.md`, and `plugin/README.md` with the account-capability boundary and the free-to-paid transition, in the same change.
- [ ] 5.2 Run `npm run sim`, `node --test plugin/test/`, `bun run check`, `bun run test`, and `mise run build-core-check`, and commit rebuilt bundles and sim artifacts.
