# Tasks

## 1. Secret generation and transport

- [ ] 1.1 Generate a per-`startProxy` 128-bit (or stronger) random secret in
  `plugin/src/v2.js` and thread it into `startProxy` options.
- [ ] 1.2 Embed the secret in the virtual provider `baseURL`
  (`http://127.0.0.1:<port>/<secret>/v1`) and keep stateless callers working.
- [ ] 1.3 Support the fallback `x-modelselect-proxy-secret` header for hosts
  that cannot embed a path segment; strip it before forwarding.

## 2. Proxy enforcement

- [ ] 2.1 Validate the secret (path prefix or header) at the very top of the
  request handler, before body read/routing; return `401` with no detail on
  mismatch.
- [ ] 2.2 Strip the secret path segment before computing `hostProtocol` and
  `targetPath`.
- [ ] 2.3 Ensure the secret is never logged, even with `verbose`.

## 3. Tests and sim

- [ ] 3.1 Unit tests in `plugin/test/proxy.test.js`: missing/wrong secret → 401;
  valid secret routes; secret stripped from forwarded path; stateless flow still
  works; fallback header accepted and stripped.
- [ ] 3.2 Sim scenarios under `sim/scenarios/plugin/` for forged stamped
  requests without the secret being rejected.
- [ ] 3.3 Run `node --check plugin/src/proxy.js` and the proxy test suite.

## 4. Docs

- [ ] 4.1 Update `docs/routing-flow.md` if the baseURL/ownership flow changes.
