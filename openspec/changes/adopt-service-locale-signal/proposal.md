# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` passes the app language to
extension services through `OPENCHAMBER_LOCALE`, the request header and
`readLocale`, and gives panels `onLocale`; linked machines forward the window
locale. The `status-section-i18n` proposal only reads `?locale=` from the
status request, so a localized host can still render an English section when
the query parameter is absent, and a machine-linked panel has no locale signal.

## What Changes

- Prefer the SDK locale signal when available, keeping the `?locale=` query as
  the fallback for stable hosts.
- Feed the resolved locale into the status view message table without changing
  row ids, control ids or schema limits.
- Pass the locale to the panel shell when the host exposes `onLocale`, so
  future panel copy can follow the app language.
- Add tests for canary signal present, query fallback, unknown locale and no
  locale, including the machine-linked case.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). The service locale signal is canary-only at the time of
  writing; remove the `-canary` postfix and set a stable floor once it
  graduates.

## Capabilities

### New Capabilities

- `service-locale-signal`: extension services and panels read the app language
  from the host signal, with the request query as a fallback.

### Modified Capabilities

- `status-section-localization`: locale resolution prefers the host signal
  over the status query parameter.

## Impact

- `openchamber-modelselect/service/src/main.js`, `service/src/view.js`,
  `panel/src/`, service and panel frame tests.

## Out of Scope

- Superseding `status-section-i18n`; this change builds on it.
- Translating data values such as model ids or task names.
- Adding a localization dependency.
- Changing which status rows exist.

@32@