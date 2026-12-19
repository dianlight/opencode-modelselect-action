# Proposal

## Why

OpenChamber 2.10.0 carries syntax colors (`syntaxKeyword`, `syntaxString`, ...)
in the ready context. The modelselect panel and status view hard-code or
approximate syntax colors for code snippets, which drift from the app theme.

## What Changes

- Read syntax colors from the ready context and apply them to code snippets in
  the panel and status view.
- Fall back to theme defaults when absent.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.10.0`.
- Stable: `@openchamber/sdk` `>=2.10.0`.

## Capabilities

### New Capabilities

- `theme-aware-syntax-colors`: extension code snippets follow the app syntax theme.

## Impact

- `openchamber-modelselect/panel/src/`, `service/src/view.js`, tests.

## Out of Scope

- Adding new code-snippet surfaces.
