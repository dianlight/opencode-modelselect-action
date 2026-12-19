# Proposal

## Why

OpenChamber canary `2.10.2-canary.20261216.59` lets an extension's OpenCode plugin take typed options. The modelselect plugin is still configured through free-form values and regex matching, so misconfiguration is only detected at runtime.

## What Changes

- Declare a typed options schema for the extension's OpenCode plugin so the host validates configuration before the plugin loads.
- Read typed options from the host-provided plugin config with the existing free-form path kept as a fallback.
- Fail soft on hosts without typed options and keep current behavior unchanged.
- Cover typed-option happy path, invalid option and old-host fallback with tests.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.2-canary.20261216.59`.
- Stable: `@openchamber/sdk` `>=2.10.2` (graduated in OpenChamber 2.10.2). This host surface is canary-only at the time of writing; remove the `-canary` postfix and set a stable floor once it graduates.

## Capabilities

### New Capabilities

`extension-plugin-typed-options`: the extension's OpenCode plugin receives validated typed options from the host.

### Modified Capabilities

- `plugin-config`: plugin configuration resolution prefers host-validated typed options.

## Impact

`plugin/src/`, `openchamber-modelselect/` manifest and plugin config, plugin tests.

## Out of Scope

- Changing routing behavior.
- Removing the free-form fallback.
- Host UI for options.
