# Proposal

## Why

OpenCode v2.6.4 truncates long tool outputs from the middle by default, keeping both head and tail and using one shared marker format that shows the omitted range and where the full output was saved. Modelselect's summaries assume end truncation, so the beginning and end of a long result can be lost or misread.

## What Changes

- Parse the shared middle-truncation marker instead of assuming a trailing cut.
- Preserve head and tail in status summaries and routing context.
- Use the saved-output reference for follow-up reads when the marker provides one.
- Cover shell, Code Mode and multi-tool outputs with tests.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.11.2`.

## Capabilities

### New Capabilities

- `tool-output-middle-truncation`: how modelselect recognizes, summarizes and follows middle-truncated output.

### Modified Capabilities

- `modelselect-tool-output`: summaries keep both ends of a truncated result.

## Impact

- `plugin/src/` output parsing and summaries.
- `openchamber-modelselect/service/src/` status builders.
- Tests and sim scenarios for truncated tool output.

## Out of Scope

- Changing OpenCode's truncation policy.
- Changing which tool outputs are truncated.
