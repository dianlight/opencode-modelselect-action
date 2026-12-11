# Design

## Context

The service currently receives `question-asked` events and reconstructs field
meaning in `openchamber-modelselect/service/src/answers.js`. OpenCode 2.4.5
provides `session.form` for authoritative form reads and answers. See
proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Read the schema before answering computable fields.
- Keep value computation shared with the existing event path.
- Preserve one-shot, default-off and no-page policies.

**Non-Goals:**

- Writing new forms or answering pages.
- Changing permission answers.

## Decisions

1. **Plugin bridges the host API.** `plugin/src/v2.js` exposes form read/answer
   calls to the service through the existing session event channel; the service
   remains the only file-I/O owner.
2. **Authoritative schema feeds existing computation.** `computeFormValues`
   keeps ownership of typed values and option checks; only the field source
   changes when the native surface exists.
3. **Capability detection is fail-soft.** Hosts below OpenCode 2.4.5 keep the
   event-derived path without manifest changes.

## Risks / Trade-offs

- [Native API shape differs] → normalize into the existing field contract before
  calling shared computation.
- [Duplicate answers] → keep one answer per session event and dedupe by form id.

## Migration Plan

Add native form fixtures, update the service and plugin tests, then rebuild the
extension bundle. Rollback disables the native path while leaving the event path
intact.
