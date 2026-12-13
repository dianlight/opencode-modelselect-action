# Proposal

## Why

Modelselect currently needs protocol-aware virtual anchors or protocol fail-soft because OpenCode builds requests with the model’s AI SDK adapter. A single OpenAI Responses virtual model backed by a translating proxy can let OpenCode stay on one supported protocol while the proxy routes to upstream providers in their native protocols.

## What Changes

- Add `modelselect/auto-rosetta`, a virtual model exposed to OpenCode as OpenAI Responses (`responses`, `@ai-sdk/openai`).
- Route `auto-rosetta` requests through the local modelselect proxy in pure proxy-translation mode: convert OpenAI Responses request/stream/events to the selected upstream provider protocol, call upstream, and convert response/stream/errors back to OpenAI Responses.
- Use `@zenmux/rosetta-ai` converters as the translation layer inside the proxy for supported protocol pairs; select concrete upstream model via existing modelselect ranking/availability/quota/budget/media rules.
- Preserve existing `auto-free-first`, `auto-go-first`, `auto-small` and any protocol-specific anchors added separately; no breaking changes to them.
- Record translation limits/fidelity gaps (reasoning signatures, provider-specific options, usage/error parity, unsupported features) as explicit failover/diagnostic behavior.

## Out of Scope

- Replacing existing `auto-free-first`, `auto-go-first`, `auto-small`, or protocol-specific anchors.
- Full provider-feature parity for every upstream-specific field.
- Changing model ranking scores, task-type config, or OpenChamber extension UI.
- Implementing a custom translator from scratch when Rosetta lacks a required pair; such gaps must be detected and reported.

## Capabilities

### New Capabilities

- `rosetta-responses-proxy`: OpenAI Responses virtual model that uses Rosetta-ai to translate requests and responses between OpenCode-facing Responses and selected upstream provider protocols.

### Modified Capabilities

None.

## Impact

- `plugin/src/v2.js`, `plugin/src/proxy.js`, shared routing/selection/protocol helpers, dependency management.
- New dependency: `@zenmux/rosetta-ai` (version and bundle/runtime constraints to be confirmed in design).
- `docs/routing-flow.md`, `plugin/README.md`, `AGENTS.md`, sim scenarios/tests.
- Higher proxy complexity: streaming SSE translation, tool-call/reasoning mapping, error/usage normalization.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `>=2.8.2-canary.0`.
- Stable: `@openchamber/sdk` `>=2.8.2`.
- No new OpenChamber SDK surface required; baseline matches current repo pin `2.8.2`.
