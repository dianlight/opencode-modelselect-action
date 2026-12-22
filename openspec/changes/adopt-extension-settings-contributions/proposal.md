# Proposal

## Why

OpenChamber 2.11.1 lets an extension declare its settings (`contributes.settings`)
and read them with `onSettings` / `readSettings()`, so the host renders text
fields, checkboxes and dropdowns and stores the values. The modelselect
extension still ships its own settings screens (the panel's "Save extension
settings" and "Save plugin settings" tabs) backed by a local service `/config`
endpoint, which duplicates host UI and keeps provider keys in the OpenCode
config.

## What Changes

- Declare modelselect settings in the extension manifest through
  `contributes.settings` (text, checkbox, dropdown) and read them with
  `readSettings()` / `onSettings`.
- Move extension-owned values (routing toggles, endpoint, probe and model
  limits) from the panel tabs to declared settings; keep the service `/config`
  surface only where it edits OpenCode's own config files.
- Take provider API keys from host settings instead of writing them into the
  OpenCode config, so the auth chain can prefer them.
- Apply settings changes on the next turn, without a restart.

## Capabilities

### New Capabilities

- `extension-settings-contributions`: declared settings schema, read/update
  semantics, precedence over local config, and keeping OpenCode config edits in
  the service.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/package.json` (`contributes.settings`),
  `openchamber-modelselect/panel/src/` (`ext-tab.js`, `plugin-tab.js`,
  `models-tab.js`), `openchamber-modelselect/service/src/main.js` (`/config`),
  tests, README.
- Relates to `modeselect-provider-apikey` and `settings-plugin-loaded-signal`;
  does not supersede them.

## Out of Scope

- Removing the service's OpenCode config file editing.
- Lead-only SDK surfaces such as icon packs.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1`.
- Stable: `@openchamber/sdk` `>=2.11.1`.
