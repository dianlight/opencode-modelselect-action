# Design

## Context

The proxy's stateless walk loop (`plugin/src/proxy.js`) classifies upstream
responses and retries on failure. A broken stream (`shape.stream && !shape.terminal`)
is classified as `invalid-output` (non-latching) but the loop advances to the
next candidate without retrying the same model. This change adds a same-model
retry with response buffering.

## Goals / Non-Goals

**Goals:**
- Retry the same candidate once when its stream breaks.
- Buffer the response so partial chunks can be discarded on failure.
- Bound memory with a configurable buffer limit.
- Fall back to immediate-forward (no retry) when the buffer limit is exceeded.

**Non-Goals:**
- Partial-generation resume (splicing partial output into retry).
- Retry on JSON (non-stream) responses.
- Changing model ranking or task config.

## Decisions

### 1. Per-candidate retry counter

A `Map<string, number>` keyed by `fullRef` tracks how many same-model retries
have been used. Max 1. The counter is per-walk (not persisted across requests),
so a model that breaks in one turn can still be retried fresh in the next turn.

### 2. Buffering strategy

- Collect all upstream chunks in a `Buffer[]` array.
- On terminal event (finish_reason, `[DONE]`, etc.): forward all buffered
  chunks to the client in order, then clear the buffer.
- On broken stream (no terminal): discard the buffer, increment the retry
  counter, re-select the same candidate, and re-request.
- If buffer size exceeds `maxBufferedStreamBytes` (default 4 MiB): switch to
  immediate-forward mode for the remainder of this attempt (no retry possible
  on break). Log a warning.

### 3. Tried-array management

When retrying, pop the ref from `tried` so the candidate can be re-selected.
The `statelessAt` index is decremented by 1 so the while-loop re-picks the
same candidate.

### 4. Abort handling

The downstream abort signal is checked before each retry. If the client
disconnected, the walk terminates immediately without retrying.

## Risks

- **HIGH RISK**: Response buffering adds latency and memory pressure. Bounded
  by `maxBufferedStreamBytes` with graceful fallback to immediate-forward.
- **MEDIUM RISK**: Retry correctness depends on conservative `invalid-output`
  classification. A model that breaks on a semantic issue (not transient)
  should not be retried.
- **LOW RISK**: Walk budget consumption by retry. Desired behavior.

## Migration Plan

1. Add `maxBufferedStreamBytes` config to proxy options (default 4 MiB).
2. Implement buffer-and-forward in the streaming response path.
3. Add per-candidate retry counter to the walk loop.
4. Add sim scenario for broken-stream retry.
5. Update `docs/routing-flow.md`.
6. Run sim + tests.