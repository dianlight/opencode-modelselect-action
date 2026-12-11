# Design

## Context

Failover reports are emitted during chain walks, but the stored pick keeps only
the selected ref and source. Logs from live sessions show excluded candidates
and not-tried counts that the user never sees. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Store one deduplicated exclusion summary per failover episode.
- Surface it in the session action and existing status tooltip.
- Keep the decision table unchanged.

**Non-Goals:**

- Adding Work Status rows or changing ranking policy.
- Rendering a new host UI surface.

## Decisions

1. **Episode-scoped summary.** The plugin accumulates exclusion entries keyed by
   canonical ref and stores reasons on the same status record as the used pick.
   Alternative: parse logs in the extension; rejected because logs are not a
   stable contract.
2. **Merged reasons.** A repeated ref joins reasons in stable order such as
   `paid-limit + unavailable` and keeps the first attempt position.
3. **Read-only view consumption.** The service reads the summary and formats it
   into the existing tooltip/action fields without new rows.

## Risks / Trade-offs

- [Large chains] → not-tried count and at most the configured cap are shown.
- [Flow drift] → update `docs/routing-flow.md` with evidence for the report step.

## Migration Plan

Add fixtures for repeated refs and mixed reasons, update plugin/service tests,
then rebuild bundles. Rollback hides the summary fields while keeping the stored
data harmless.
