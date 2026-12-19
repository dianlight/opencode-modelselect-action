# Proposal

## Why

OpenCode 2.6.0 applies Console workspace config (`model`, `default_agent`,
`compaction`, `tool_output`, `media`, `warming`, `agents`) automatically, with
user and project config still overriding. The modelselect plugin does not
account for Console-supplied defaults, so it can override a Console-set model
or agent.

## What Changes

- Respect Console workspace config as a lower-precedence layer in routing
  defaults, below user and project config.
- Avoid overriding a Console-set default agent or model without cause.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `provider-model-selection`: Console workspace config respected as a layer.

## Impact

- `plugin/src/`, `core/`, tests.

## Out of Scope

- Implementing Console config fetching.
