# Design

## Context

The extension manifest (`openchamber-modelselect/package.json`) declares
`contributes`; the panel (`ext-tab.js`, `plugin-tab.js`, `models-tab.js`) reads
and writes settings through the local service `GET/POST /config`
(`service/src/main.js`), which is also the only owner of file I/O and edits
OpenCode's config. OpenChamber 2.11.1 adds `contributes.settings` plus
`onSettings` / `readSettings()`. See `proposal.md`.

## Goals / Non-Goals

**Goals:**
- One declared schema for extension-owned settings, rendered and stored by the host.
- Provider keys out of the OpenCode config, read live without a restart.

**Non-Goals:**
- Removing the service or its OpenCode config editing.
- Migrating model or provider mappings.

## Decisions

- **Manifest is the schema source.** Declare settings once in
  `contributes.settings` and let the host render them. Alternative: keep the
  panel tabs and mirror values into host settings (rejected: two sources of
  truth).
- **Read at startup, subscribe for changes.** `readSettings()` fills defaults;
  `onSettings` applies updates on the next turn. No restart is needed.
- **Precedence: host settings > service config** for extension-owned keys. A
  one-time migration reads the old service value, writes it to host settings,
  and only then removes it from the OpenCode config.
- **Keep the panel tabs for OpenCode-owned config** (models, agents, providers).

## Risks / Trade-offs

- Older hosts without `contributes.settings` → keep the panel tabs as the
  fallback when `readSettings` is unavailable.
- Double source during migration → idempotent migration that removes the old
  key only after the host value is confirmed.
- Provider keys in host settings → the panel shows configured/unset only and
  never echoes the value back.

## Migration Plan

1. Read extension-owned values from the service.
2. Write them to host settings.
3. Remove them from the OpenCode config.
   Rollback: the panel fallback keeps reading the service values until removed.
