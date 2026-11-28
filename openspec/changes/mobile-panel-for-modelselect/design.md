# Design

## Context

See `proposal.md` for motivation. The extension has one settings panel frame
(`panel/index.html` → `panel/main.js`) mounted on the desktop/web rail. The
panel is presentation only: every read and write goes through
`host.serviceRequest` to the local service, which owns all file I/O and is
spawned by the host on the server the phone connects to. The manifest declares
no file capability, so the phone needs no new grant.

The host's phone shell loads the extension catalog from the connected server.
Big frames need an explicit opt-in (`panel.mobile: true`); Work Status sections
and blocks mount without one. Every phone frame receives `ready.device`
(`formFactor`, `pointer`, `insets`, `keyboard`). The current panel CSS is a
single flex-column shell with small 12px controls, so it needs touch-sized
spacing on a phone but no second page.

## Goals / Non-Goals

**Goals:**

- The panel appears as a workspace-drawer tab on the phone.
- The same three tabs, form state and service requests work at ~360px with a
  coarse pointer.
- The opt-in and the phone layout are covered by tests and the sim.

**Non-Goals:**

- A separate phone entry point, bundle or tab set.
- Service, routing, quota or model-selection changes.
- New permissions, actions, commands or chat surfaces.

## Decisions

**Manifest opt-in, raised floor.** Add `panel.mobile: true` and raise
`engines.openchamber` to `>=2.8.1`, the version whose SDK documents the opt-in
and `ready.device`, and which the repo already pins. Keeping the old `>=2.7.2`
floor was considered: older hosts ignore unknown manifest keys, but then the
phone would silently lose the panel with no way to tell the user why. A single
floor makes the supported surface explicit.

**One frame, device class.** Read `ready.device` in `onReady`, add a phone class
to the mounted shell when `formFactor === 'phone'`, and keep CSS rules
scoped to that class. Layout rules live in `panel/src/dom.js`; the entry stays a
single load-and-render shell. A separate phone HTML/bundle was rejected: it
would duplicate the three tabs and their unsaved-edit handling.

**Theme tokens only.** Phone rules change size, wrapping and safe-area padding,
never colour. All colours still come from the host's `--oc-*` variables applied
by `applyHostReady`, so the phone frame follows the same theme as the rail.

**Height best-effort.** `host.setHeight` sizes frames where the host honours it;
a phone workspace tab manages its own scrolling, so the existing `fitHeight`
call is skipped when the phone class is active. Removing it everywhere was
rejected because other surfaces still depend on it.

**Test at the real boundaries.** The manifest test parses the real manifest
with the SDK schema; the panel-frame test drives the committed bundle in a fake
frame with a phone `ready.device` and the real service over HTTP; the sim adds a
device input to its panel adapter and a phone scenario. This catches stale
bundles and layout regressions without a browser.

## Risks / Trade-offs

- [A phone host omits `ready.device`] → Default to the existing desktop
  layout; the opt-in still opens the panel, just without touch sizing.
- [The SDK UI kit's controls stay small on a coarse pointer] → Increase the
  panel's own gaps and tap targets, and let the kit controls inherit the larger
  body font; do not fork kit components.
- [The service is asleep or unapproved] → The existing error banner already
  explains how to allow it; no phone-specific error path.
- [Raising the engine floor blocks older hosts] → Those hosts cannot show a
  phone panel anyway; the update path is the same reinstall as other extension
  updates, paired with an extension version bump.

## Migration Plan

Bump the extension version, opt the panel in, rebuild the committed bundle and
reinstall/update from the existing folder, ZIP or URL source. No data migration:
the config files and service routes are unchanged. Rollback is restoring the
previous package version.
