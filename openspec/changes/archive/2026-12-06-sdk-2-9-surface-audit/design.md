# Design

## Context

OpenChamber stable `2.9.0` and OpenCode `2.4.5` have graduated the canary lines
this repository adopted during the 2026-12 canary cycle. The last surface audit
targeted OpenChamber `2.8.1` / OpenCode `2.4.2`.

## Goals / Non-Goals

**Goals:**

- Audit the `@openchamber/sdk` `2.9.0` surface against the declared engine floor.
- Retire workarounds the stable surface now provides natively.

**Non-Goals:**

- Adopting canary-only features.
- Changing the model scoring or ranking pipeline.

## Decisions

- The audited stable floor moves from `2.8.1` to `2.9.0`; the `sdk-surface-parity`
  spec requirement is updated in the same change.
- Workarounds retired by the stable surface are listed in the proposal's impact
  section and removed in follow-up implementation tasks.

## Migration Plan

Update the manifest, plugin shared core and extension README together, run the
sim suite and the surface-parity checks; archive once complete.
