# Proposal

## Why

OpenChamber canary `2.10.3-canary.20261216.60` stops telling agents to re-arm a wait to watch what already wakes them. The modelselect waits guidance still instructs agents to re-arm waits, causing redundant wait registrations and extra turns.

## What Changes

- Remove re-arm instructions from the wait guidance when the host already wakes the session.
- Keep re-arm instructions only on hosts without the wake behavior.
- Cover the guidance text and wait lifecycle with tests and a sim scenario.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.3-canary.20261216.60`.
- Stable: none. This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `modelselect-waits`: wait guidance no longer asks agents to re-arm waits that already wake them.

## Impact

`plugin/src/` wait guidance, `openchamber-modelselect/service/src/`, tests and sim scenarios.

## Out of Scope

- Changing when waits fire.
- Changing wake delivery.
- Host wait UI.
