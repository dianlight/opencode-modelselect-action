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

- Declare OpenCode floors for both behaviors in the proxy specs: `>=2.4.3` for
  gzip request bodies and `>=2.3.2` for GPT-6.2 Responses caching.
- Decode `Content-Encoding: gzip` request bodies before inspection, failover
  rewriting, or upstream forwarding; preserve the encoding contract when
  forwarding.
- Keep the leading developer message and cacheable prefix byte-stable when
  re-resolving a failed candidate or landing a fail-soft turn.
- Reject or fail over explicitly when a compressed body cannot be decoded or
  the cache prefix cannot be preserved; never send a corrupted body upstream.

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

- `fluid-virtual-failover`: gzip and cache failures join the shared failover
  decision table; documented in `docs/routing-flow.md`.

## Impact

- `plugin/src/proxy.js`, `plugin/src/v2.js`, shared routing helpers.
- `docs/routing-flow.md`, `plugin/README.md`, sim scenarios.
- Stable floor: OpenChamber `2.8.2` bundles OpenCode `2.4.3`.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: `@openchamber/sdk` `>=2.8.2`.
- Minimum OpenCode: `>=2.4.3` for gzip bodies, `>=2.3.2` for GPT-6.2 Responses
  caching; bundled or external server.
