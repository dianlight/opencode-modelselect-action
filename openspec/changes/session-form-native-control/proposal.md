# Proposal

## Why

OpenCode 2.4.5 lets server plugins list, create, read, answer and cancel session
forms through `session.form`. The modelselect service currently reconstructs
forms from `question-asked` event content and guesses field meanings from
normalized key names, which breaks when a form field is renamed or conditional.

## What Changes

- Use the native `session.form` surface to read the authoritative form schema
  before answering computable fields.
- Keep `question-asked` events for discovery and the existing default-off
  permission and form switches.
- Do not answer pages or standing permissions; answers remain one-shot.
- Keep the event-derived path for servers below OpenCode 2.4.5.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.9.1-canary.20261207.50`.
- Stable: OpenChamber `>=2.9.1`.
- Minimum OpenCode: `>=2.4.5`.

## Capabilities

### New Capabilities

- `session-form-native-control`: authoritative form reads and answers through
  the plugin session form API.

### Modified Capabilities

(none)

## Impact

- `plugin/src/v2.js`, `openchamber-modelselect/service/src/answers.js`,
  `openchamber-modelselect/service/src/main.js`, tests and sim scenarios.
- Shared field-value computation stays in `core/`.

## Out of Scope

- Answering agent pages from a service.
- Changing the permission answer flow.
- Removing support for older hosts.
