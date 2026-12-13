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
- Reject undecodable/unsupported bodies terminally, and fail over explicitly
  when a cache prefix cannot be preserved.

**Non-Goals:**

- Response compression, ranking changes, or UI changes.
- Replacing translation proxy behavior.

## Decisions

- Decode before failover rewriting whenever `Content-Encoding` is present.
  Gzip handling is header-driven with no OpenCode-version gate (an older
  server simply never sends gzip); forward a body that arrived gzipped as
  gzip again, with `content-encoding: gzip` set deliberately and
  `content-length` recomputed from exactly those bytes, rather than silently
  dropping `Content-Encoding`.
- An undecodable body (400 `modelselect_request_decode`, decompression bombs
  included) or an unsupported encoding (400
  `modelselect_request_encoding`) is a terminal rejection, never forwarded
  and never a failover input: the model identity lives inside the
  undecodable bytes, so no candidate can fix it.
- Capture the cacheable prefix once per request and restore it into every
  candidate body (byte-identical on passthrough, spliced into the target's
  leading developer/system slot after translation); a prefix no target shape
  can carry is a classified failover input, not a silent degradation.
- Gate only the cache-prefix behavior on its OpenCode floor (`>=2.3.2`) and
  keep non-GPT-6.2 routes unchanged.
- Both requirements live in one change because they share the proxy body and
  failover decision path.

## Risks / Trade-offs

- Decoding large bodies costs memory; reuse existing proxy limits (the
  decoded output is capped at the request byte limit).
- Cache prefix preservation constrains how rewrites are applied; rewrites must
  be prefix-preserving or fail over.

## Migration Plan

Apply at the declared floors, add sim scenarios, update `docs/routing-flow.md`
in the same change, verify `npm run sim`, then archive.

## Open Questions

(none)
