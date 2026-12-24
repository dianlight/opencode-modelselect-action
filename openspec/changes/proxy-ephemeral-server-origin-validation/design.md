# Design

## Context

`startProxy` (plugin/src/proxy.js ~1082) creates `http.createServer` and binds
`server.listen(0, '127.0.0.1')`. The handler reads stamped headers from
`req.headers` (~1216-1221), resolves `stateless = !stampedProvider || !stampedModel`,
and, for stamped requests, forwards to the resolved upstream with the user's
token attached when no `authorization` header is present (~1630-1636). There is
no validation that the peer is the OpenCode host that owns the session.

## Goals / Non-Goals

**Goals:**

- Reject any request that does not prove it originates from this plugin's host
  process, before routing or token resolution.
- Keep all existing flows (session stamped traffic, stateless small-model /
  title / generate) working without host changes beyond baseURL.
- Avoid depending on browser-style headers, which OpenCode's Node fetch does not
  send.

**Non-Goals:**

- Unix socket / named pipe transport (OpenCode provider `baseURL` is an HTTP
  URL; no socket client support exists in this codebase).
- Origin/Referer allowlisting as the primary control (unreliable for non-browser
  clients).
- Credential logging or secret persistence.

## Defense comparison

1. **Peer/origin validation (Origin/Referer/Sec-Fetch-*)**: cheap, but OpenCode's
   fetch sends none of these by default, so a strict check breaks every request;
   a lax check is trivially spoofed by a local process. Rejected as primary.
2. **Per-session shared secret in a custom header** (`x-modelselect-proxy-secret`):
   strong, but requires the host to echo it on every request; the `http.request`
   hook already rewrites headers, so it is feasible, yet it adds a second
   secret-bearing header that must be stripped and never logged.
3. **Secret in the proxy `baseURL` path** (e.g.
   `http://127.0.0.1:<port>/<secret>/v1`): travels automatically with every
   request, including stateless callers that never hit session hooks; no header
   handling; trivially validated by `wireProtocolFromPath`/path prefix. Chosen
   as primary, with the custom-header variant as a fallback for hosts that
   cannot embed a path segment.

## Recommended defense

Generate a 128-bit (or stronger) random secret per `startProxy` invocation in
`v2.js`, embed it in the virtual provider `baseURL`
(`http://127.0.0.1:<port>/<secret>/v1`), and have `startProxy` validate that
every request path begins with `/<secret>/` before routing. Strip the secret
segment before computing `hostProtocol`/`targetPath`. Requests lacking or
mismatching the segment return `401` with no body detail and no token
resolution. Keep a secondary check accepting `x-modelselect-proxy-secret` for
compatibility, removing it from `SKIP_REQUEST_HEADERS`-adjacent forwarding (never
forward it).

## Fallback story

If a host cannot embed the secret in the path, accept the same value via the
`x-modelselect-proxy-secret` request header (validated, then stripped). If
neither is present, reject. Stateless callers that resolve through
`resolveFallback` still need the path secret because they never carry session
headers; the baseURL carries it for them.

## Non-goals (explicit)

- No breaking of non-session flows: stateless small-model/title/generate calls
  keep working because their baseURL carries the secret.
- No credential logging: the secret is never logged, even in verbose mode.
- No change to `isCredentialHeader` or the credential denylist.

## Migration Plan

Implement in `proxy.js` + `v2.js`, add unit tests in `plugin/test/proxy.test.js`
(secret required, wrong/missing → 401, valid path stripped, stateless still
works) and sim scenarios under `sim/scenarios/plugin/`; run `node --check` and
the proxy suite.
