# Proposal: enhanced-plugin-session-management-canary

## Why

Plugin session management currently lacks adequate state preservation across turn boundaries, leading to unnecessary session resets, lost context, and workarounds that users must implement manually. The canary SDK introduces improved session state handling and persistence mechanisms that should be leveraged by the modelselect plugin.

## What Changes

- Enhance session state preservation through model failovers and anchor changes
- Reduce the need for workaround prompts or manual resets
- Support persistent session markers with graceful degradation
- Ensure session ID stability across model switches
- Integrate with canary SDK's session persistence APIs

## Minimum OpenChamber SDK

- Canary: `@openchamber/sdk` `2.12.1-canary.20261225.71`
- Stable: N/A (canary-only feature)

## Capabilities

### New Capabilities

- `enhanced-session-management`: defines how the plugin manages session state across turn boundaries with state preservation, reduced workarounds, persistent marker support, and session ID stability
- `persistent-marker-failover`: graceful failover when persistent variant is unavailable, recording `+persistent-fallback` in status

### Modified Capabilities

- Plugin session handoff: updated to preserve state across remote server switches, plugin unloads, and Code Mode restarts using canary SDK persistence APIs
- Session state tracking: improved preservation and restoration across turn boundaries

## Impact

- `plugin/src/v2.js` session state management and persistence
- `plugin/src/proxy.js` session ID handling and stability
- `openchamber-modelselect/service/src/` session state tracking and restoration
- `core/` session compactation and state migration improvements