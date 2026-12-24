# Proposal

## Why

`plugin/src/proxy.js::startProxy` binds an HTTP server to `127.0.0.1`
on an ephemeral port (`server.listen(0, '127.0.0.1', …)`, `server.unref()`).
The request handler performs no peer, origin, or session validation: any local
process that discovers the port can POST a request carrying the stamped
`x-modelselect-*` headers (`HEADER_PROVIDER`, `HEADER_MODEL`,
`HEADER_ENDPOINT`, `HEADER_ENDPOINT_PATH`, `HEADER_PROTOCOL`,
`HEADER_VIRTUAL`) and make the proxy forward upstream using the user's captured
bearer token (see the `if (!headers.authorization) { token = getToken(…);
headers.authorization = Bearer … }` block). The stamped headers are stripped
from the forwarded set (`SKIP_REQUEST_HEADERS`) but are read from `req.headers`
before that, so a forged stamped request is indistinguishable from a real one.

## What Changes

- Add a per-proxy-instance authentication gate to `startProxy`: validate every
  inbound request against a secret that only the OpenCode host process holds
  before any routing/token logic runs; reject with `401` otherwise.
- Keep the existing `x-modelselect-*` stamping as routing metadata, but require
  an additional credential that is never derivable from the stamped headers.
- Provide a documented fallback for clients that send no `Origin`/`Referer`/
  `Sec-Fetch-*` headers (OpenCode's Node fetch sends none): the secret is
  embedded in the proxy `baseURL` path so it travels with every request without
  relying on browser-style headers.
- Document the non-goals: no breaking of non-session plugin flows (stateless
  Small Model / title / generate still work), no credential logging, no
  change to the credential denylist (`isCredentialHeader`).

## Out of Scope

- Replacing the localhost proxy with a Unix socket / named pipe (considered;
  see `design.md`), because OpenCode's provider `baseURL` is an HTTP URL and
  the host's fetch has no socket support in this codebase.
- Changing `SKIP_REQUEST_HEADERS` or `isCredentialHeader` semantics.
- Persisting or logging the per-session secret.

## Capabilities

### New Capabilities

- `proxy-ephemeral-server-auth`: every request to the ephemeral proxy must
  carry a per-instance secret; unstamped/unauthenticated requests are rejected
  before token resolution.

### Modified Capabilities

(none)

## Impact

- `plugin/src/proxy.js` (`startProxy`, request handler, `server.listen`),
  `plugin/src/v2.js` (baseURL construction, secret generation/storage),
  `plugin/test/proxy.test.js`, `sim/scenarios/plugin/`.

## Minimum OpenChamber SDK version

(none: header handling is internal to the proxy and independent of the host
version)
