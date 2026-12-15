# Design

## Context

OpenChamber stable `2.10.1` and OpenCode `2.5.1` have graduated the canary lines
this repository adopted during the 2026-12 canary cycle. The last surface audit
targeted OpenChamber `2.9.0` / OpenCode `2.4.5` and was never applied to the
main specs; the extension still pins `@openchamber/sdk` `2.8.2`.

## Goals / Non-Goals

**Goals:**

- Audit the `@openchamber/sdk` `2.10.1` surface against the declared engine floor.
- Retire workarounds the stable surface now provides natively.
- Supersede the `2.9.0` audit, which is archived as outdated by this change.

**Non-Goals:**

- Adopting canary-only features.
- Changing the model scoring or ranking pipeline.

## Decisions

- The audited stable floor moves from `2.9.0` to `2.10.1`; the `sdk-surface-parity`
  spec requirement is updated in the same change, carrying the unlanded `2.9.0`
  delta forward.
- Workarounds retired by the stable surface are listed in the proposal's impact
  section and removed in follow-up implementation tasks.
- Canary `2.10.2-canary.20261215.58` is built from the stable `2.10.1` commit and
  exposes no additional SDK surface, so no `-canary` change is needed.

## Migration Plan

Update the manifest, plugin shared core and extension README together, run the
sim suite and the surface-parity checks; archive once complete.
