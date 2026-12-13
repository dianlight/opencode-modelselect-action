# Design

## Context

A modelselect tool card already renders the pick through `contributes.tools`.
OpenChamber 2.10.0 adds `card.open`, which lets the card open its extension panel.
See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Add a panel action to the card.
- Pass the displayed task type and tier into panel context.
- Fail softly on hosts without `card.open`.

**Non-Goals:**

- Changing the card field set or host rendering.
- Adding new panel tabs.

## Decisions

1. **Manifest declares the action.** `card.open` is used from the card contract;
   no synthetic deep link or hidden URL is introduced.
2. **Context is copied from the current pick.** The plugin includes task type and
   tier in the action payload; the panel reads them through the existing session
   context path.
3. **Open is side-effect free.** The action must not send a prompt, change the
   pick or write an override.

## Risks / Trade-offs

- [Older host] → the action is omitted and the card still renders.
- [Missing context] → the panel opens without preselection instead of guessing.

## Migration Plan

Update the manifest, plugin tool tests and panel context tests, then rebuild the
bundle. Rollback removes the action from the manifest.
