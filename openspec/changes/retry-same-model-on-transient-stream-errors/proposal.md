# Proposal

## Why

When a model's response stream breaks mid-generation (HTTP 200 with a truncated
SSE body, or a 2xx body whose stream ended without a terminal event), the proxy
currently classifies it as `invalid-output` (non-latching) and immediately
advances to the next candidate in the ranked chain. This means a transient
network blip or a momentary upstream hiccup permanently skips a model that
might have answered successfully on a second attempt. The candidate is not
latched (so it remains eligible later), but the current turn still loses it —
and if the chain is short or other candidates are also unavailable, the turn
fails with "no candidate left" even though a simple retry of the same model
could have succeeded.

The proxy already detects broken streams (`shape.stream && !shape.terminal`)
and marks them non-latching. What is missing is a **same-model retry** before
advancing: retry the identical candidate once, and only move on if the retry
also fails.

## What Changes

- Add a per-candidate same-model retry counter (max 1) to the stateless walk
  loop in `plugin/src/proxy.js`. When a stream breaks (`invalid-output`
  verdict) and the candidate has not yet been retried, re-select the same
  candidate instead of advancing `statelessAt`.
- Undo the `tried` push for the retried candidate so it can be picked again
  without being skipped by the tried-filter.
- Keep the candidate unlatched during the retry (consistent with
  `invalid-output` being in `NON_LATCHING_KINDS`).
- **Buffer the upstream response stream in memory** before forwarding to the
  client, so that on a broken stream the partial chunks can be discarded and
  the retry starts clean. On a successful terminal stream, forward all buffered
  chunks to the client in order.
- Apply the walk deadline (`statelessWalkDeadlineMs`) to the retry attempt so
  a slow model that breaks and retries slowly still hits the deadline.
- Record the retry in session status and `docs/routing-flow.md`.

## Capabilities

### New Capabilities

- `transient-stream-retry`: same-model retry on a broken stream before
  advancing to the next chain candidate.

### Modified Capabilities

- `fluid-virtual-failover`: failover walk gains a same-model retry step for
  `invalid-output` verdicts.
- `proxy-hardening`: response buffering for stream retry.

## Impact

- `plugin/src/proxy.js` (walk loop, streaming response handling, buffer logic).
- `docs/routing-flow.md` (document the retry step).
- Sim scenarios under `sim/scenarios/plugin/` (new scenario for broken-stream
  retry).

## Risks

### HIGH RISK — Response buffering

The proxy currently streams chunks to the client as they arrive (low latency,
low memory). Buffering the entire response before forwarding adds:

- **Latency**: the client sees nothing until the stream either completes or
  fails. For successful streams this is a pure regression in time-to-first-byte.
- **Memory**: large responses (big code files, long documents) are held in
  memory for the duration of the stream. Under concurrency this could pressure
  the host process.
- **Complexity**: the buffer must handle backpressure, client disconnects
  mid-buffer, and partial chunks that span buffer boundaries. A bug here
  could corrupt or drop responses.
- **Interaction with prompt-cache prefix**: buffered chunks must preserve the
  exact byte sequence for the cache prefix to remain stable across retries.

Mitigation: buffer only up to a configurable size limit
(`maxBufferedStreamBytes`, default 4 MiB). If the buffer exceeds the limit,
fall back to the current behavior (forward immediately, no retry on break).
This bounds memory and latency while still covering the common case.

### MEDIUM RISK — Retry correctness

A model that breaks on attempt 1 may produce a *different* (possibly worse)
answer on attempt 2. The retry is only justified when the failure is clearly
transient (broken stream, not a model capability issue). The `invalid-output`
classification must remain conservative to avoid retrying on semantic failures.

### LOW RISK — Walk budget consumption

The retry consumes walk deadline budget. A slow model that breaks and retries
slowly still hits `statelessWalkDeadlineMs`. This is the desired behavior but
may cause unexpected "no candidate left" if the budget is too tight.

## Out of Scope

- Partial-generation resume (splicing partial output into the retry request).
- Retry on non-stream (JSON) responses that fail differently.
- Changing model ranking or task config.
- UI changes.