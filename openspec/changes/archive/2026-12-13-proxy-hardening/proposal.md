# Proposal

## Why

OpenCode `2.4.3` sends gzip-compressed request bodies to OpenCode endpoints, and
`v2.3.2`/`v2.4.2` changed GPT-6.2 Responses routing so the system prompt travels
as a leading developer message and is cached from the second step. Modelselect's
proxy rewrites bodies for failover and re-resolves candidates, so it must decode
compressed bodies before rewriting and keep the cacheable prefix stable across
failover. The external OpenCode server mode means both behaviors must hold for
bundled and external instances.

## What Changes

- Declare host floors for both behaviors in the proxy specs: `>=2.4.3` is the
  OpenCode release that sends gzip request bodies, and `>=2.3.2` gates GPT-6.2
  Responses caching. Proxy gzip handling itself is header-driven and carries
  no OpenCode-version gate: an older server never sends gzip, so the path is
  inert for it.
- Decode `Content-Encoding: gzip`/`x-gzip` request bodies before inspection,
  failover rewriting, or upstream forwarding; when forwarding a body that
  arrived gzipped, re-encode it as gzip with matching `content-encoding` and
  recomputed `content-length`, rather than silently dropping or duplicating
  the header.
- Keep the leading developer message and cacheable prefix byte-stable when
  re-resolving a failed candidate or landing a fail-soft turn.
- Reject an undecodable or unsupported-encoding body terminally (400
  `modelselect_request_decode` / 400 `modelselect_request_encoding`); no
  candidate can fix a body whose model identity is inside undecodable bytes,
  so decode failure is not a failover input. A cache prefix that cannot be
  preserved is instead classified as a failover input. Never send a corrupted
  body upstream.

## Out of Scope

- Changing model ranking, task config, or provider catalogs.
- Response-body compression or transport-level compression settings.
- UI changes and host fetch runtime.
- Replacing `auto-llm-bridge` or `auto-rosetta` translation behavior.

## Capabilities

### New Capabilities

- `proxy-request-gzip-handling`: gzip-aware request-body handling in the
  modelselect proxy.
- `failover-prompt-cache-integrity`: cache-stable system prompt across failover
  and landed fail-soft turns.

### Modified Capabilities

- None in this change. Gzip decode/encoding failures join the proxy's explicit
  terminal-rejection path (not the `fluid-virtual-failover` decision table);
  cache-prefix failures are specified by the new
  `failover-prompt-cache-integrity` capability. `docs/routing-flow.md` is
  updated in the same change.

## Impact

- `plugin/src/proxy.js`, `plugin/src/v2.js`, shared routing helpers.
- `docs/routing-flow.md`, `plugin/README.md`, sim scenarios.
- Stable floor: OpenChamber `2.8.2` bundles OpenCode `2.4.3`.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: `@openchamber/sdk` `>=2.8.2`.
- Minimum OpenCode: `>=2.3.2` for GPT-6.2 Responses caching. Gzip handling has
  no OpenCode-version gate: the proxy decodes whenever the header is present
  (hosts `>=2.4.3` send it); bundled or external server.
