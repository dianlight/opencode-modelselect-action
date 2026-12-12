# Design

## Context

Task-type detection uses prompt text and cached agent docs. Canary SDK access to
Project Knowledge plans and todos offers a saved source of the same intent. See
proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Read current plan and todo text as routing hints.
- Keep explicit user mapping authoritative.
- Store only derived task type and hint source.

**Non-Goals:**

- Writing plans or todos.
- Changing task ranking or score weights.

## Decisions

1. **Hint, not override.** Plan text is evaluated after explicit configuration and
   the agent-task map; the first authoritative source wins.
2. **Derived-value cache only.** No plan or todo body enters modelselect status,
   caches or reports. This keeps the extension's file-I/O ownership boundary.
3. **Host detection is fail-soft.** Without the canary read surface, detection
   continues from prompts and agent docs.

## Risks / Trade-offs

- [Stale plan] → hints are re-read on task resolution and never persisted.
- [Ownership drift] → update `docs/routing-flow.md` if the hint changes who owns
  task type selection.

## Migration Plan

Add fixtures for plan hints, conflicting user mappings and absent surfaces, run
plugin and sim tests, rebuild bundles. Rollback disables the hint reader.
