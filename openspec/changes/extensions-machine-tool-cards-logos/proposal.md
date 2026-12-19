# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets extensions draw a machine's links, tool cards and logos in its chats. Machine-routed sessions currently lose the provider logos and tool-card rendering the extension ships.

## What Changes

- Render provider logos, links and tool cards for machine-routed sessions when the host exposes the surface.
- Keep the current rendering path for local sessions and older hosts.
- Scope machine data to its owning machine and fail soft on missing logos.
- Add tests and a sim scenario for a machine session with a tool card.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-machine-tool-cards`: an extension can draw machine links, tool cards and logos in its chats.

### Modified Capabilities

- `provider-logos-for-modelselect`: logos render on machine-routed sessions when the host supports it.

## Impact

`openchamber-modelselect/service/src/` and `panel/src/`, service/panel tests.

## Out of Scope

- Changing logo assets.
- Rendering on machines the user has not paired.
- Host renderer.
