# enhanced-plugin-session-management-canary

## Purpose

Improve plugin session management with better state preservation across turn boundaries, optimizing the actual experience by reducing unnecessary session resets and workarounds. This spec addresses common pain points where sessions are prematurely reset, context is lost, or workarounds are needed for maintaining session state.

## Minimum OpenChamber SDK

`2.12.1-canary.20261225.71`

**Note**: This spec is only implementable with canary channel update. The enhanced session management features require the canary SDK's improved session state handling and persistence mechanisms.

## Requirements

### Requirement: Session state preservation across turns

The plugin SHALL preserve session state (conversation history, model selections, tool results, pending forms) across turn boundaries without unnecessary resets. The system SHALL maintain session integrity even when model routing changes or failovers occur.

#### Scenario: State preserved through model failover

- **GIVEN** a session with accumulated conversation history and tool results
- **WHEN** a model failover occurs (current candidate becomes unavailable)
- **THEN** the session state is preserved intact, and the failover dispatches to the next candidate without losing context

#### Scenario: State preserved through anchor change

- **GIVEN** a session where the virtual anchor is resolved to a different concrete model
- **WHEN** the anchor resolution changes
- **THEN** the session state (history, selections, results) is merged or preserved according to a defined policy, and no full session reset is performed

### Requirement: Reduced session reset workarounds

The plugin SHALL minimize the need for workarounds to maintain session state, such as:

- Manual session re-initialization after model changes
- Workaround prompts to re-request dropped context
- Extra tool calls to restore lost state

#### Scenario: No workaround needed after routing change

- **GIVEN** a turn where the model is changed mid-task
- **WHEN** the routing changes
- **THEN** the session context is automatically maintained; no user-facing workaround or re-prompt is required

### Requirement: Persistent session markers with graceful degradation

The plugin SHALL support `+persistent` status markers (as added in OpenCode v2.6.7) for sessions that should maintain state across turns, with graceful failover when the persistent variant is unavailable on the current candidate.

#### Scenario: Persistent marker failover

- **GIVEN** a session with `+persistent` marker active
- **WHEN** the current candidate does not support the Persistent variant
- **THEN** the plugin fails over to the next candidate in the ranked chain, records `+persistent-fallback` in status, and continues without aborting the request

### Requirement: Session ID stability across model switches

The session ID SHALL remain stable when the concrete model changes during a session, ensuring that downstream consumers (ACP, plugins, remote clients) can track the session without needing to re-establish connections or re-authenticate.

#### Scenario: Stable session ID on model switch

- **GIVEN** an active session with session ID `ses-abc123`
- **WHEN** the resolved model changes due to routing or failover
- **THEN** the session ID `ses-abc123` remains unchanged, and all session references continue to work

## Capabilities

### New: enhanced-session-management

Defines how the plugin manages session state across turn boundaries with:

- State preservation through model failovers and anchor changes
- Reduced need for workaround prompts or manual resets
- Persistent session marker support with graceful degradation
- Session ID stability across model switches

### Modified: plugin session handoff

Updates the plugin's session handoff mechanism to preserve state across remote server switches, plugin unloads, and Code Mode restarts, using the canary SDK's improved persistence APIs.

## Impact

- `plugin/src/v2.js` session state management and persistence
- `plugin/src/proxy.js` session ID handling and stability
- `openchamber-modelselect/service/src/` session state tracking and restoration
- `core/` session compactation and state migration improvements