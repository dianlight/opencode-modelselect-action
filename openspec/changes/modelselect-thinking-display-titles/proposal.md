# Proposal

## Why

OpenCode v2.6.7 adds `"titles"` and `"updates"` to Claude `thinking.display` on Anthropic Messages and Bedrock Converse. Modelselect's reasoning status does not carry those display modes, so the reasoning surface can lose the model's intended title/update structure.

## What Changes

- Map Claude `thinking.display` `titles` and `updates` into modelselect's reasoning status.
- Preserve the display mode across failover and model switch.
- Add tests for Anthropic Messages and Bedrock Converse.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.11.2`.

## Capabilities

### New Capabilities

- `thinking-display-titles`: how modelselect represents Claude reasoning titles and updates.

### Modified Capabilities

- `modelselect-reasoning-status`: reasoning rows can carry a display mode.

## Impact

- `plugin/src/proxy.js` request/response mapping.
- `openchamber-modelselect/service/src/` reasoning status.
- Tests for both wire protocols.

## Out of Scope

- Changing the reasoning content itself.
- Changing OpenCode's thinking display implementation.
