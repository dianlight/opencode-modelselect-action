# Proposal

## Why

The daily canary `OpenChamber Canary 2.8.2-canary.20261130.37` (nightly of main,
built on OpenCode `2.4.3`) extends the SDK with Durable Object WebSocket
hibernation handlers and demand-driven background timers
(`@opencode/sdk/workerd`, `@opencode/sdk/workerd/effect`), and the same canary line
introduced host-side idle suspension of background work. The modelselect extension
already carries a pending change for how delivery and wait checks hold on a
suspended session (`idle-suspension`), but it still needs a contract for how
extension wake sources register with — and wake from — the host's hibernation
mechanism.

## What Changes

- Define how an extension's scheduled or event-driven wake source registers as a
  hibernation-aware source with the host.
- Specify that a hibernating session's delivery holds and resumes through the
  host's wake, without extension-side timers.
- Keep the `service-schedule-refresh` declared wakes compatible with hibernation.

## Out of Scope

- Changing host scheduling or wake dispatch internals.
- The TUI plugin runtime and alarm forwarding (tracked separately as
  `tui-plugin-runtime`).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.2-canary.20261130.37`.
- Stable: OpenChamber `>=2.8.2`.

## Capabilities

### New Capabilities

- `host-idle-hibernation`: defines how extension wake sources hibernate and wake
  with an idle host session.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/` wake registration.
- `core/` wake source interfaces shared with the plugin.

## Validation

- Add sim scenarios for hibernation-aware wake registration and resume-on-wake.
- Run `npm run sim` and the service test suite.
