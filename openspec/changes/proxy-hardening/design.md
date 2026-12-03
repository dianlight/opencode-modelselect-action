# Design

## Context

OpenCode `2.4.3` compresses request bodies to OpenCode endpoints; `v2.3.2`
and `v2.4.2` changed GPT-6.2 Responses system-prompt placement for caching.
Both changes land in the modelselect proxy path, which reads and rewrites
bodies for failover. See `docs/routing-flow.md` for the current ownership and
failover flow; the target flow inserts body decoding before inspection and
preserves the cache prefix across re-resolves.

## Goals / Non-Goals

**Goals:**

- Inspect and rewrite gzip request bodies correctly, bundled or external server.
- Preserve the leading developer message and cacheable prefix across failover.
- Fail explicitly when a compressed body cannot be decoded or a prefix cannot
  be preserved.

**Non-Goals:**

- Response compression, ranking changes, or UI changes.
- Replacing translation proxy behavior.

## Decisions

- Decode before failover rewriting; forward with the original encoding contract
  rather than silently dropping `Content-Encoding`.
- Treat cache prefix changes as a classified failover input, not a silent
  degradation.
- Gate each behavior on its own OpenCode floor and keep non-GPT-6.2 routes
  unchanged.
- Both requirements live in one change because they share the proxy body and
  failover decision path.

## Risks / Trade-offs

- Decoding large bodies costs memory; reuse existing proxy limits.
- Cache prefix preservation constrains how rewrites are applied; rewrites must
  be prefix-preserving or fail over.

## Migration Plan

Apply at the declared floors, add sim scenarios, update `docs/routing-flow.md`
in the same change, verify `npm run sim`, then archive.

## Open Questions

(none)
