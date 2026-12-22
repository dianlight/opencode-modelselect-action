# Design

## Context

`plugin/src/proxy.js` keeps a translated stream alive only while a terminal
event is seen (`isTerminalChatChunk`, `TERMINAL_RESPONSES_EVENTS`); a stream
without one is answered with a truncation error. OpenCode 2.6.5 continues a
turn after an empty stop response. See `proposal.md`.

## Goals / Non-Goals

**Goals:**
- An empty terminal stop does not fail, latch or exclude a candidate.
- Malformed or truncated streams keep failing as today.

**Non-Goals:**
- Reimplementing the host's continuation logic.
- Changing truncation error envelopes.

## Decisions

- **Terminal detection first, then emptiness.** A response counts as an empty
  stop only when the protocol's terminal event (finish reason or
  `response.completed`) was seen and carried no content. No terminal event
  stays a failure. This ordering prevents a dead stream from being excused as
  an empty answer.
- **Reuse the shared decision table** (`fluid-virtual-failover`) rather than a
  new prose classifier: the empty-stop outcome maps to "completed", with no
  latch and no episode exclusion.
- **Verify by replay** with the sim harness: one fixture with an empty stop and
  one with a stream cut before its terminal event.

## Risks / Trade-offs

- [An empty stop that is really a truncation] → require the terminal event
  before applying the empty-stop rule.
- [Turn accounting changes] → keep per-turn budget accounting in the proxy
  unchanged; the host re-calls the model, which is not a new turn for us.
