# llm-bridge-responses-proxy Specification

## Purpose

Provides an OpenCode-facing OpenAI Responses virtual model that transparently routes to selected upstream models by translating protocol data through the proxy.

## ADDED Requirements

### Requirement: OpenAI Responses virtual model registration

The plugin MUST register `modelselect/auto-llm-bridge` as a virtual model whose OpenCode-facing API protocol is OpenAI Responses.

#### Scenario: Model is selectable

- **WHEN** the plugin registers virtual models
- **THEN** `modelselect/auto-llm-bridge` is available for selection
- **AND** its OpenCode-facing protocol is OpenAI Responses

### Requirement: Proxy translates request to selected upstream protocol

For requests sent to `modelselect/auto-llm-bridge`, the proxy MUST translate the OpenAI Responses request into the protocol required by the selected concrete upstream model before calling upstream.

#### Scenario: Upstream uses a different protocol

- **WHEN** OpenCode sends an OpenAI Responses request for `modelselect/auto-llm-bridge`
- **AND** the selected upstream model requires a different supported protocol
- **THEN** the proxy sends an upstream request in that target protocol
- **AND** the upstream request preserves the user-visible intent of the original request

### Requirement: Proxy translates upstream response back to OpenAI Responses

The proxy MUST translate upstream responses, including streaming events, into OpenAI Responses format before returning them to OpenCode.

#### Scenario: Streaming response translated

- **WHEN** the upstream model returns a streaming response in its native protocol
- **THEN** OpenCode receives OpenAI Responses streaming events
- **AND** text, tool-call, completion, and error signals are mapped to Responses semantics

### Requirement: Existing routing rules select upstream model

The proxy MUST select the concrete upstream model using existing modelselect task, tier, preference, availability, quota, budget, media, and failover rules.

#### Scenario: Ranked candidate selected

- **WHEN** multiple upstream candidates are eligible
- **THEN** the selected candidate follows existing modelselect selection order
- **AND** ineligible candidates are excluded for the same reasons as other modelselect routing

### Requirement: Unsupported translation is explicit

When request or response translation cannot faithfully represent required semantics for the selected upstream path, the proxy MUST fail explicitly or fail over according to existing failover policy; it MUST NOT silently drop required tool calls, user content, or terminal errors.

#### Scenario: Unsupported translation path

- **WHEN** a required request or response feature cannot be translated for the selected upstream
- **THEN** the proxy records an explicit translation failure
- **AND** it either fails over to another eligible candidate or returns an explicit error

### Requirement: Legacy virtual models remain unchanged

The addition of `modelselect/auto-llm-bridge` MUST NOT change behavior of existing `auto-free-first`, `auto-go-first`, or `auto-small` virtual models.

#### Scenario: Legacy model selected

- **WHEN** a user selects an existing legacy virtual model
- **THEN** routing, failover, status, and announce behavior remain unchanged
