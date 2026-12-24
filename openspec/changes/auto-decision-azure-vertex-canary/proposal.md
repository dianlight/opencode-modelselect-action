# Proposal

## Why

OpenCode v2.6.7 adds Azure OpenAI and Google Vertex AI support to
`decision()` and `decisions` using existing auth. The `auto-decision` virtual
anchor currently only routes to providers that expose the decisions protocol
on the custom inference route; Azure and Vertex models are excluded even
though they now support it.

## What Changes

- Add Azure OpenAI and Google Vertex AI as eligible providers for the
  `auto-decision` anchor when the deployed OpenCode version supports them.
- Route through the existing auth flow instead of requiring separate
  credentials.
- Keep the decision protocol compatibility gate intact so unsupported
  providers remain excluded.

## Out of Scope

- Implementing Azure or Vertex decision endpoints in OpenCode.
- Changing the decision schema or criteria handling.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.3-canary.20261223.68`.
- Stable: OpenChamber `>=2.11.2`.

## Capabilities

### New Capabilities

- `auto-decision-azure-vertex`: defines Azure and Vertex eligibility for the
  `auto-decision` anchor.

### Modified Capabilities

- `decision-routing-hint`: extends provider eligibility for decision routing.

## Impact

- `core/` model capability and routing tables.
- `plugin/src/` decision anchor resolution.
