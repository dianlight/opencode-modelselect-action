# model-type-task-compatibility-canary

## Purpose

Extend virtual anchor routing to consider model type compatibility for task selection, optimizing model selection based on model capabilities (vision, code, decision, etc.) versus task requirements. This ensures the selected model is capable of handling the specific task type, reducing failures and improving success rates.

## Minimum OpenChamber SDK

`2.12.1-canary.20261225.71`

**Note**: This spec is only implementable with canary channel update. The model type compatibility gate and task-aware routing require the canary SDK's enhanced model catalog and routing capabilities.

## Requirements

### Requirement: Model type task compatibility

The plugin SHALL evaluate model type compatibility between the virtual anchor's resolved concrete model and the task requirements before dispatching a turn. The system SHALL classify models into types such as `chat`, `code`, `vision`, `decision`, `embedding`, `image`, `video`, `music`, `speech`, `transcription`, and SHALL reject models whose type does not match the task requirements.

#### Scenario: Vision-capable model selected for image task

- **GIVEN** a virtual anchor resolving a model with `model_type: vision` or `model_type: multimodal`
- **WHEN** the task requires image input or visual understanding
- **THEN** the model is selected and `+model-type-compatible` is recorded in the status source marker

#### Scenario: Model type mismatch rejection

- **GIVEN** a virtual anchor resolving a code-specialized model for a creative writing task
- **WHEN** type checking is performed
- **THEN** the model is excluded with reason `model type mismatch (code vs creative-writing)` and the chain advances to the next compatible candidate

### Requirement: Task-aware candidate chain ordering

The candidate chain SHALL be ordered to prefer models whose `model_type` matches the detected task type. The ordering algorithm SHALL consider:

- Primary model type match
- Secondary fallback types (e.g., multimodal as fallback for vision-only)
- Provider-specific model type annotations from the catalog
- Reasoning effort compatibility with the task complexity

#### Scenario: Ordered candidate selection

- **GIVEN** a task requiring code generation with a virtual anchor
- **WHEN** the chain is walked to find a candidate
- **THEN** models with `model_type: code` are preferred first, followed by `multimodal`, then `chat` models with code capabilities

### Requirement: Automatic type detection from task prompt

The system SHALL infer the required model type from the task prompt's content and structure. This includes:

- Detecting code-related patterns (import statements, function definitions, algorithm descriptions)
- Detecting vision-related patterns (image references, visual descriptions, base64-encoded images)
- Detecting decision-related patterns (optimization problems, classification tasks, structured output)
- Detecting embedding-related patterns (vector operations, similarity searches, clustering)
- Detecting media-related patterns (audio, video, music generation)

#### Scenario: Prompt-based type inference

- **GIVEN** a prompt containing "Write a Python function to sort an array"
- **WHEN** type detection runs
- **THEN** the required type is inferred as `code`, and only code-capable models are considered

- **GIVEN** a prompt containing "Describe the scene in this image"
- **WHEN** type detection runs
- **THEN** the required type is inferred as `vision`, and only vision-capable models are considered

## Capabilities

### New: model-type-compatible-routing

Defines how the plugin selects and fails over models based on type compatibility with the task. Includes:

- Type-aware candidate chain ordering
- Automatic task type detection from prompts
- Graceful failover when no compatible model is available
- Status marker `+model-type-compatible` or `–model-type-mismatch` recorded in turn results

### Modified: virtual anchor resolution

Extends the virtual anchor resolution pipeline to include a type compatibility check step before the final model selection. The check runs after the initial candidate ranking but before dispatch.

## Impact

- `plugin/src/v2.js` routing and failover paths
- `plugin/src/proxy.js` candidate selection with type awareness
- `openchamber-modelselect/service/src/` status reporting and model catalog enrichment
- `data/model-config.json` - model type annotations for existing models