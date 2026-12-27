# auto-decision-azure-vertex

## Requirements

### Requirement: Azure and Vertex decision eligibility

The `auto-decision` anchor SHALL include Azure OpenAI and Google Vertex AI
models when the deployed OpenCode version supports the decisions protocol on
those providers, using existing auth.

#### Scenario: Azure decision support available

- **GIVEN** the deployed OpenCode supports decisions on Azure OpenAI
- **WHEN** the `auto-decision` anchor resolves
- **THEN** Azure OpenAI models are included in the candidate chain

#### Scenario: Vertex decision support available

- **GIVEN** the deployed OpenCode supports decisions on Google Vertex AI
- **WHEN** the `auto-decision` anchor resolves
- **THEN** Vertex AI models are included in the candidate chain
