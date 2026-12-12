# Design

## Context

Task routing is deterministic from config and local detection. OpenCode 2.4.6
exposes an experimental decision/classify surface that can answer bounded
questions. This is useful only as a hint when local routing is ambiguous.

## Goals / Non-Goals

**Goals:**

- Improve ambiguous task-type selection without changing explicit routing.
- Fail closed: no classifier means no behavior change.
- Bound latency/cost with timeout, cheap model choice, and fixed schema.

**Non-Goals:**

- Replacing the routing table with LLM decisions.
- Adding network-dependent behavior outside the configured OpenCode/model path.

## Decisions

1. **Hint, not authority.** The classifier runs only after explicit sources
   (`requested`, `taskType`, agent-task-map, clear local rule) produce no
   confident answer. Alternative: classifier-first routing. Rejected because it
   adds latency/cost and can drift.
2. **Strict allowlist schema.** Accept only `{taskType: <known id>}` (or
   equivalent bounded enum). Unknown ids, malformed JSON, or timeout => ignore.
   Alternative: free-form rationale. Rejected because routing needs a stable
   machine value.
3. **Capability + config gate.** Require OpenCode >=2.4.6 capability signal and
   a local opt-in/default-off flag until proven. Alternative: always on.
   Rejected while surface is experimental.
4. **Cheap model only.** Use configured small/decision model; never spend a
   premium route on classification.

## Risks / Trade-offs

- [Classifier latency] → hard timeout (e.g. 800ms) and single attempt.
- [Wrong hint] → allowlist + confidence gate + existing fallback route.
- [Experimental API drift] → capability probe and fail-soft fallback.

## Migration Plan

Add capability probe and flag (default off), land tests/sim, then consider
default-on after metrics. Rollback is disabling the flag.
