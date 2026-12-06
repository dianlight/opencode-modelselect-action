# Proposal

## Why

OpenCode `2.4.4` lets a plugin using the `session.http.request` hook set
`event.response` and answer model HTTP requests directly. Modelselect currently
reaches custom gateways through a local translating proxy and a custom fetch
transport. The hook response surface makes a custom gateway, mock, or request
interception a plugin-side concern. With the shared and external OpenCode server
supported by the extension, the same hook applies when the model traffic goes
through an external OpenCode instance, not only the bundled one.

## What Changes

- Declare the OpenCode floor (`>=2.4.4`) for hook-provided model responses in
  both bundled and external OpenCode server modes.
- When the hook sets `event.response`, return it to OpenCode as the model answer
  and skip upstream transport for that request, without leaking response bodies
  or credentials into logs.
- Preserve existing virtual anchors and proxy-translation paths for requests
  where no hook response is set, and hand back to normal failover when the hook
  declines to answer.
- Record interception use in session status and dedupe reports as for other
  resolved pick changes.

## Out of Scope

- Replacing `auto-free-first`, `auto-go-first`, `auto-small`, or the
  `auto-llm-bridge` and `auto-rosetta` translation proxies.
- Full upstream provider feature parity for hook-provided responses.
- UI changes, host fetch runtime, and effect-client internals.

## Capabilities

### New Capabilities

- `plugin-http-response-intercept`: plugin-provided responses for model HTTP
  requests through the `session.http.request` hook.

### Modified Capabilities

- `fluid-virtual-failover`: interception is a first-class terminal outcome in
  the failover decision table, documented in `docs/routing-flow.md`.

## Impact

- `plugin/src/v2.js`, `plugin/src/proxy.js`, shared routing helpers.
- `docs/routing-flow.md`, `plugin/README.md`, `AGENTS.md`, sim scenarios.
- Stable-gated: the hook response surface is new in OpenCode `2.4.4`, which is
  bundled by OpenChamber stable `2.9.0` (released 2026-12-05, OpenCode `2.4.4`).

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.3-canary.0`.
- Stable: `@openchamber/sdk` `>=2.9.0` (released 2026-12-05, carries OpenCode
  `2.4.4`).
- Minimum OpenCode: `>=2.4.4`, whether the server is bundled or external.
