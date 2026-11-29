# Proposal

## Why

OpenChamber 2.8.2-canary.20261129.35 suspends background work while a session is
idle (idle CPU in the desktop app fell from 8.4% to 3.4% of a core and background
requests from about 3,800 to 450 an hour) and holds queued messages for idle
sessions. The modelselect service already treats refreshes as host-driven through
the schedule and keeps no timer running while idle, but the behavior of delivery
and wait checks against suspended sessions is not yet specified.

## What Changes

- Specify how the host suspends background work for a session idle beyond the
  configured threshold.
- Specify how delivery and wait checks hold on a suspended session and resume on
  the host wake.
- Keep the activity/status view honest about suspended sessions.

## Out of Scope

- Changing how the host schedules or dispatches wakes.
- The TUI plugin runtime and alarm forwarding (tracked separately as
  `tui-plugin-runtime`).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.2-canary.20261129.35`.
- Stable: OpenChamber `>=2.8.2`.

## Capabilities

### New Capabilities

- `idle-suspension`: defines how an idle session suspends background work and how queued delivery waits on suspension.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/main.js`
- `openchamber-modelselect/service/src/view.js`
- `plugin/src/shared/` delivery and wait helpers
