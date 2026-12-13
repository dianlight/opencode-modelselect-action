# Tasks

## 1. Inbound credential stripping

- [x] 1.1 Drop `authorization`/`proxy-authorization`/`cookie`/`cookie2`/`x-api-key`/`api-key` and credential-shaped inbound headers before forwarding, and verify unit tests cover each.
- [x] 1.2 Apply captured provider headers after caller headers so an inbound header cannot clobber them, and verify a provider `authorization` survives an inbound one.
- [x] 1.3 Resolve the bearer token per candidate with `getToken(providerID)`, and verify two candidates on different providers each get their own token.

## 2. Validation

- [x] 2.1 Run `node --check` on `plugin/src/proxy.js` and the proxy/rosetta-proxy unit suites, and verify all pass.
