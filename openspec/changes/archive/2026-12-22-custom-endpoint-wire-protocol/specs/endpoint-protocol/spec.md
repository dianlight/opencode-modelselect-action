# Endpoint Protocol Specification

## Purpose

Separate the wire protocol (how to serialize a request) from the endpoint
(route label, where to send it) in the routing metadata, so that Console
partner (`custom`) models are correctly classified for Rosetta translation
and proxy passthrough.

## ADDED Requirements

### Requirement: Protocol field in model config

The system SHALL store a `protocol` field alongside `endpoints` and
`endpoint_paths` in `data/model-config.json`. Each model ref SHALL map to
one of: `chat`, `messages`, `responses`, `google`, `systemone`, `decisions`,
or `null` (unknown). The field SHALL be derived by the maintenance script,
never hand-edited.

#### Scenario: Protocol derived for partner model

- **WHEN** the maintenance script processes a Console partner model whose
  provider metadata declares an OpenAI-compatible API
- **THEN** the model's `protocol` is set to `chat` and its `endpoint` is
  set to `custom`.

#### Scenario: Protocol for decision model

- **WHEN** the maintenance script processes a model whose `model_types`
  include `decision` and whose provider is OpenRouter
- **THEN** the model's `protocol` is set to `decisions` and its `endpoint`
  is set to `custom`.

#### Scenario: Unknown protocol for legacy config

- **WHEN** a cached config predates the `protocol` field
- **THEN** `protocolFor` returns `null`, Rosetta eligibility falls back to
  the endpoint token, and only a model with no endpoint metadata either is
  treated as the provider-default `chat`. A `custom` route is never treated
  as `chat`.

### Requirement: Protocol resolution

The system SHALL resolve a model's protocol via `protocolFor(config, model)`
with provider-scoped → bare-id → normalized-basename matching, defaulting to
`null` if no match is found.

#### Scenario: Canonical id resolution

- **WHEN** `protocolFor` is called with a canonical model id (e.g.
  `lingdt-decision-fast-1-0`) that is not a direct map key
- **THEN** it resolves to the same protocol as the full provider ref
  (`openrouter/antdigital/lingdt-decision-fast-1.0:free`).

### Requirement: Rosetta eligibility consults protocol

The system SHALL use `protocolFor(...) ?? endpoint` (with the
provider-default `chat` only when neither is known) for Rosetta
eligibility, so that a `custom`-route model with `protocol: chat` is
translatable, and one with `protocol: decisions` or `null` is excluded with
a reported reason.

#### Scenario: Chat-capable custom model admitted to Rosetta

- **WHEN** a model has `endpoint: custom` and `protocol: chat`
- **THEN** `canTranslateTarget` returns `true` and the model is admitted to
  Rosetta translation.

#### Scenario: Decisions model excluded from Rosetta

- **WHEN** a model has `endpoint: custom` and `protocol: decisions`
- **THEN** it is excluded from Rosetta paths with reason
  `unsupported protocol (decisions)`.

### Requirement: Proxy passthrough for custom endpoints

The proxy SHALL forward requests to `/inference/custom/<conn_id>` without
Rosetta Responses/chat translation (passthrough), preserving the request body
and response bytes.

#### Scenario: Custom endpoint passthrough

- **WHEN** a request targets a `custom` endpoint
- **THEN** `isPassthroughPath` returns `true` and the proxy forwards the
  request body unchanged.

### Requirement: Selection gate on protocol

The routing chain SHALL exclude candidates whose protocol is incompatible
with the dispatch path. A candidate with `protocol: decisions` on a chat path
SHALL be excluded with reason `protocol incompatible (decisions)`.

#### Scenario: Decisions model excluded from chat chain

- **WHEN** a chat-typed virtual anchor resolves a model with
  `protocol: decisions`
- **THEN** the model is excluded from the chain with reason
  `protocol incompatible (decisions)`.
