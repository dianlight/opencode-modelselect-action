# Design

## Context

Quota data comes from a plugin-written snapshot and a service-owned live Go
probe; the view adds explanatory text about shared dollars in more than one
place. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Build one quota payload for all modelselect quota views.
- Prefer live meters, fall back to the snapshot, label the source.
- Explain shared dollars once.

**Non-Goals:**

- Adding provider credentials or usage scraping.
- Changing row order or icons.

## Decisions

1. **Single builder.** `service/src/quota.js` owns a payload builder that reads
   live Go meters first and the plugin snapshot second, with a `source` field.
2. **View consumes the payload.** `view.js` derives allowance, bar, reset and
   tooltip text from the same payload; duplicate literal explanations are
   removed.
3. **No service timer.** Refreshes happen on host wakes and existing quota
   events, preserving the host as the only scheduler.

## Risks / Trade-offs

- [Live probe partial failure] → keep the successful meters and mark unavailable
   fields from the snapshot rather than dropping the whole payload.
- [Snapshot absent] → hide the allowance row instead of inventing a token cap.

## Migration Plan

Add fixtures for live, snapshot and absent allowance data, update view and
service tests, rebuild the bundle. Rollback restores separate view strings.
