# gateway-protocol-integration

## Purpose

Integrate the existing `endpoint-protocol` specification metadata with modelselect routing to properly handle Console partner models through the proxy, ensuring correct Rosetta translation and passthrough for custom inference routes. This spec builds on the `endpoint-protocol` specification (stable since OpenCode v2.11.2) and extends it with modelselect-specific routing capabilities.

**Note**: This spec does NOT have a `*-canary*` postfix because it is implementable in stable OpenCode (`>=2.11.2`), as the underlying `endpoint-protocol` metadata infrastructure already exists.

## Minimum OpenCode SDK

`>=2.11.2` (stable compatible since `endpoint-protocol` spec exists)

## Requirements

### Requirement: Protocol field in model config

The system SHALL store a `protocol` field alongside `endpoints` and `endpoint_paths` in `data/model-config.json`. Each model ref SHALL map to one of: `chat`, `messages`, `responses`, `google`, `systemone`, `decisions`, or `null` (unknown). The field SHALL be derived by the maintenance script, never hand-edited.

#### Scenario: Protocol derived for partner model

- **WHEN** the maintenance script processes a Console partner model whose provider metadata declares an OpenAI-compatible API
- **THEN** the model's `protocol` is set to `chat` and its `endpoint` is set to `custom`

#### Scenario: Protocol for decision model

- **WHEN** the maintenance script processes a model whose `model_types` include `decision` and whose provider is OpenRouter
- **THEN** the model's `protocol` is set to `decisions` and its `endpoint` is set to `custom`

### Requirement: Protocol resolution

The system SHALL resolve a model's protocol via `protocolFor(config, model)` with provider-scoped → bare-id → normalized-basename matching, defaulting to `null` if no match is found.

#### Scenario: Canonical id resolution

- **WHEN** `protocolFor` is called with a canonical model id that is not a direct map key
- **THEN** it resolves to the same protocol as the full provider ref

### Requirement: Rosetta eligibility consults protocol

The system SHALL use `protocolFor(...) ?? endpoint` (with the provider-default `chat` only when neither is known) for Rosetta eligibility, so that a `custom`-route model with `protocol: chat` is translatable, and one with `protocol: decisions` or `null` is excluded with a reported reason.

#### Scenario: Chat-capable custom model admitted to Rosetta

- **WHEN** a model has `endpoint: custom` and `protocol: chat`
- **THEN** `canTranslateTarget` returns `true` and the model is admitted to Rosetta translation

#### Scenario: Decisions model excluded from Rosetta

- **WHEN** a model has `endpoint: custom` and `protocol: decisions`
- **THEN** it is excluded from Rosetta paths with reason `unsupported protocol (decisions)`

### Requirement: Proxy honors the declared protocol on custom endpoints

The proxy SHALL route requests to `/inference/custom/<conn_id>` by their declared wire protocol (`x-modelselect-protocol`, from `protocolFor`), applying Rosetta translation when that protocol is translatable and forwarding the body unchanged (passthrough) when no translatable protocol is declared.

#### Scenario: Custom endpoint with declared chat protocol translated

- **WHEN** a stamped auto-rosetta request targets a `custom` endpoint whose declared protocol is `chat`
- **THEN** the proxy translates the Responses body to chat completions and forwards it to the partner base path

#### Scenario: Custom endpoint passthrough

- **WHEN** a request targets a `custom` endpoint with no declared protocol or a passthrough-only protocol (`decisions`/`systemone`)
- **THEN** `isPassthroughPath` (or the protocol passthrough gate) returns `true` and the proxy forwards the request body unchanged

### Requirement: Selection gate on protocol

The routing chain SHALL exclude candidates whose protocol is incompatible with the dispatch path. A candidate with `protocol: decisions` on a chat path SHALL be excluded with reason `protocol incompatible (decisions)`.

#### Scenario: Decisions model excluded from chat chain

- **WHEN** a chat-typed virtual anchor resolves a model with `protocol: decisions`
- **THEN** the model is excluded from the chain with reason `protocol incompatible (decisions)`

## Capabilities

### New: gateway-protocol-integration

Integrates `endpoint-protocol` metadata with modelselect routing for:

- Console partner model classification (custom route vs standard route)
- Rosetta translation eligibility determination
- Proxy passthrough vs translation gate decision
- Protocol compatibility gates in the routing chain

### Modified: virtual anchor selection

Extends virtual anchor selection to check model `protocol` before selecting the routing path. Models with incompatible protocols are excluded before the chain walk begins, improving routing efficiency and reducing unnecessary candidate exclusions during dispatch.

## Impact

- `data/model-config.json` - protocol field population by maintenance script
- `plugin/src/v2.js` routing and Rosetta translation decisions
- `plugin/src/proxy.js` custom endpoint protocol handling and passthrough gate
- `openchamber-modelselect/service/src/` protocol resolution and Rosetta eligibility
- `core/` protocolFor function and catalog enrichment