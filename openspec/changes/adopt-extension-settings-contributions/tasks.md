# Tasks

## 1. Settings schema

- [ ] 1.1 Declare extension-owned settings under `contributes.settings` in `openchamber-modelselect/package.json` (text, checkbox, dropdown, stable keys). Verify: `bun run check` accepts the manifest and the extension card renders every field.
- [ ] 1.2 Add a settings module in `panel/src` that reads `readSettings()` at startup and subscribes with `onSettings`. Verify: unit test with a mocked host returns defaults and applies an update.

## 2. Migrate values

- [ ] 2.1 Inventory extension-owned keys in the service `/config` payload (`service/src/main.js`) and map each to a declared setting. Verify: the mapping covers every key or marks it OpenCode-owned.
- [ ] 2.2 Implement the idempotent migration: read from the service, write to host settings, then remove from the OpenCode config only after the host value is confirmed. Verify: a test runs it twice and ends with one source.
- [ ] 2.3 Keep the panel tabs for OpenCode-owned config and hide migrated fields. Verify: panel test shows only the remaining fields.

## 3. Precedence and privacy

- [ ] 3.1 Resolve extension values as host settings > service config, with panel fallback when `readSettings` is unavailable. Verify: tests for both host generations.
- [ ] 3.2 Treat provider API keys as write-only in the panel (configured/unset) and never render the value. Verify: panel test asserts the value never appears in the DOM.

## 4. Docs

- [ ] 4.1 Update `README.md` and `openchamber-modelselect/README.md` with the settings split. Verify: both describe the settings card and the service `/config` scope.
