# Spec Delta

## Purpose

Defines how the modelselect proxy normalizes outbound provider settings so OpenAI-compatible upstreams receive only string provider values.

## ADDED Requirements

### Requirement: Non-string provider settings are not forwarded

The proxy SHALL remove a `provider` request field when its value is not a string before forwarding the request to an OpenAI-compatible upstream.

#### Scenario: Object provider setting is present

- **WHEN** a forwarded request body contains `provider` as an object, array, number, or boolean
- **THEN** the upstream request omits the `provider` field
- **AND** other request fields remain unchanged

#### Scenario: String provider setting is present

- **WHEN** a forwarded request body contains `provider` as a string
- **THEN** the upstream request preserves the string value unchanged

#### Scenario: Provider setting is absent

- **WHEN** a forwarded request body contains no `provider` field
- **THEN** the proxy forwards the body without adding a `provider` field
