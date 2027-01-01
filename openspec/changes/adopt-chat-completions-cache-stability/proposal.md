# Proposal

## Why

OpenCode v2.6.x states that supported Chat Completions models keep prompt caches intact on updates. Modelselect already carries `failover-prompt-cache-integrity` workarounds (archived) for failover paths; this change adopts the stable host behavior for normal chat-completions updates so we can remove remaining cache-busting workarounds and rely on host cache stability where supported.

## What Changes

- Detect when the active host/model path is a supported Chat Completions cache-stable path.
- Stop applying modelselect-side prompt-cache-busting mutations on those paths.
- Keep existing cache-integrity behavior for unsupported providers/models and for failover cases not covered by the host guarantee.
- Document the supported/unsupported boundary.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.12.1`.

## Capabilities

### New Capabilities

- `chat-completions-cache-stability`: rely on host-kept prompt caches for supported Chat Completions updates.

### Modified Capabilities

- `prompt-cache-integrity`: normal updates no longer mutate cache keys when the host guarantees stability.

## Impact

- `plugin/src/proxy.js`, request/body normalization paths.
- Tests/sim for chat-completions update cache stability.

## Out of Scope

- Prompt cache TTL policy (`prompt-cache-ttl-per-model`).
- UI cache-hit display.
