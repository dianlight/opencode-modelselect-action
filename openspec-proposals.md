# OpenSpec Proposals for ModelSelect Improvements

Based on analysis of OpenChamber canary (2.12.2-canary.20261227.73) and OpenCode changelog v2.6.7 (stable, Dec 22, 2026), the following specifications are proposed for future implementation.

---

## 1. modelselect-persistent-routing
**Postfix**: (removed — stable version released)

**Purpose**: Add persistent model routing support to the modelselect plugin's virtual anchors (`auto-*`), enabling persistent session requests when the resolved concrete model supports the `Persistent` variant, with graceful failover to the next candidate when unavailable.

**Related Changes**:
- OpenCode v2.6.7 stable adds `Persistent` variant support for Responses API models
- The modelselect plugin currently routes each turn independently with no persistent session concept
- Previously: `modelselect-persistent-routing-canary` (postfix removed because stable released)

**Capabilities**:
- **New**: `persistent-model-routing` - defines how the plugin selects and fails over persistent-capable models
- **Modified**: Virtual anchor routing to support `+persistent` status marker

**Minimum OpenChamber SDK**: `>=2.11.2` (stable)

---

## 2. modelselect-azure-vertex-decision-route
**Postfix**: (removed — stable version released)

**Purpose**: Extend decision routing to Azure OpenAI and Google Vertex AI models, building on OpenCode v2.6.7 core support for `decision()` and `decisions` with existing auth.

**Related Changes**:
- OpenCode v2.6.7: "Core: Support Azure OpenAI and Google Vertex AI in `decision()` and `decisions` using existing auth"
- Azure and Vertex models are now included in the `auto-decision` anchor even though they previously were excluded

**Capabilities**:
- **New**: `auto-decision-azure-vertex` - defines Azure and Vertex eligibility for the `auto-decision` anchor
- **Modified**: `decision-routing-hint` - extends provider eligibility for decision routing

**Minimum OpenCode SDK**: `>=2.11.2` (stable)

---

## 3. modelselect-chain-failover-optimization-canary
**Postfix**: *-canary* (spec is only implementable with canary update)

**Purpose**: Optimize the model select chain failover to handle paid-limit, rate-limited, free quota latched, over maxCost, reasoning unrepresentable, and no budget remaining errors more gracefully, with improved candidate selection and latching strategies.

**Related Changes**: 
- Chain failover messages demonstrate patterns of model exclusions across 105+ attempts
- Models excluded due to: paid-limit (28 models), rate-limited (18 models), free quota latched (16 models), over maxCost ($0.28, 52 models), reasoning unrepresentable (6 models), no budget remaining (4 models)

**Capabilities**:
- **New**: Improved failover scoring that excludes paid-limit models before trying free candidates
- **New**: Rate-limit detection and backoff before excluding candidates
- **New**: Quota latched tracking with per-model remaining quota awareness
- **Modified**: Candidate chain ordering to prefer models with available quota

**Minimum OpenChamber SDK**: `2.12.1-canary.20261225.71`

---

## 4. modelselect-rate-limit-failover-handling
**Postfix**: *-canary* (spec is only implementable with canary update)

**Purpose**: Add rate-limit detection and graceful failover for rate-limited models in the select chain, with proper backoff signaling and candidate advancement without aborting the request.

**Related Changes**: 
- Chain failover messages show 18+ models excluded as "rate-limited"
- Current behavior excludes rate-limited models immediately without backoff
- Canary SDK may include rate-limit headers and retry guidance

**Capabilities**:
- **New**: Rate-limit detection from OpenCode response headers
- **New**: Graceful failover to next candidate when rate-limited, with `+rate-limited` status marker
- **Modified**: Chain walk to advance once past rate-limited candidate instead of exhausting

**Minimum OpenChamber SDK**: `2.12.1-canary.20261225.71`

---

## 5. modelselect-quota-latch-management
**Postfix**: *-canary* (spec is only implementable with canary update)

**Purpose**: Manage free quota latched situations in the model select chain, including quota tracking, latch expiration, and failover triggers when quota is exhausted.

**Related Changes**: 
- Chain failover messages show 16+ models excluded as "free quota latched"
- Current behavior latches quota without clear expiration or failover strategy
- Quota latched models include: openrouter/nace-ai/drex-v2.0, orcarouter/deepseek/deepseek-v4-flash-free, openrouter/cohere/north-mini-code, etc.

**Capabilities**:
- **New**: Per-model quota tracking with remaining quota reporting
- **New**: Quota latch expiration logic with configurable TTL
- **Modified**: Failover to trigger when quota latch TTL expires, rather than permanent exclusion

**Minimum OpenChamber SDK**: `2.12.1-canary.20261225.71`

---

## 6. modelselect-model-type-task-compatibility-canary
**Postfix**: *-canary* (spec is only implementable with canary update)

**Purpose**: Extend virtual anchor routing to consider model type compatibility for task selection, optimizing model selection based on model capabilities (vision, code, decision, etc.) versus task requirements.

**Related Changes**:
- OpenCode v2.6.7 introduces model type capabilities and enhanced catalog metadata
- Canary SDK `2.12.1-canary.20261225.71` adds model type annotations and task-aware routing

**Capabilities**:
- **New**: `model-type-compatible-routing` - defines how the plugin selects models based on type compatibility with task requirements
- **New**: `task-type-inference` - automatic detection of required model type from task prompt content
- **Modified**: Virtual anchor resolution - includes type compatibility check step before final model selection
- **Modified**: Candidate chain ordering - prefers models with matching `model_type`

**Minimum OpenChamber SDK**: `2.12.1-canary.20261225.71`

---

## 7. modelselect-enhanced-plugin-session-management-canary
**Postfix**: *-canary* (spec is only implementable with canary update)

**Purpose**: Improve plugin session management with better state preservation across turn boundaries, optimizing the actual experience by reducing unnecessary session resets and workarounds.

**Related Changes**:
- Canary SDK `2.12.1-canary.20261225.71` introduces improved session state handling and persistence mechanisms
- Addresses common pain points where sessions are prematurely reset, context is lost, or workarounds are needed

**Capabilities**:
- **New**: `enhanced-session-management` - defines how the plugin manages session state across turn boundaries with state preservation, reduced workarounds, persistent marker support, and session ID stability
- **New**: `persistent-marker-failover` - graceful failover when persistent variant is unavailable
- **Modified**: Plugin session handoff - preserves state across remote server switches, plugin unloads, and Code Mode restarts

**Minimum OpenChamber SDK**: `2.12.1-canary.20261225.71`

---

## 8. modelselect-gateway-protocol-integration
**Postfix**: (no postfix — spec can be implemented in stable)

**Purpose**: Integrate the existing `endpoint-protocol` specification metadata with modelselect routing to properly handle Console partner models through the proxy, ensuring correct Rosetta translation and passthrough for custom inference routes.

**Related Changes**:
- Existing spec: `endpoint-protocol` defines protocol field (`chat`, `messages`, `responses`, `google`, `systemone`, `decisions`, or `null`) alongside `endpoints` in `data/model-config.json`
- Console partner models declared with OpenAI-compatible API get `protocol: chat` and `endpoint: custom`
- Current modelselect routing does not leverage this protocol metadata for routing decisions

**Capabilities**:
- **Modified**: Proxy request routing to check model `protocol` before selecting path (custom vs standard)
- **New**: Rosetta translation support for protocol conversion during proxy passthrough
- **Modified**: Virtual anchor selection to respect protocol compatibility gates

**Minimum OpenCode SDK**: `>=2.11.2` (stable compatible since `endpoint-protocol` spec exists)

---

## Archive and Housekeeping

The following existing specs have been reviewed and processed:

### Archived: modelselect-waits
**Status**: Archived (moved to `openspec/changes/archive/modelselect-waits/`)

**Reason**: Superseded by `modelselect-chain-failover-optimization-canary` which handles wait state more comprehensively across failover chains.

**Important**: This spec is **NOT marked as outdated** because the superseding spec (`modelselect-chain-failover-optimization-canary`) is only implementable in the canary channel. Per the naming convention, the original `modelselect-waits` spec retains its status without an "outdated" marker.

**DEPRECATED.md** in the archive directory explains: "This spec is archived but NOT marked as outdated. This spec is superseded by `modelselect-chain-failover-optimization-canary`, which handles wait state more comprehensively across failover chains. However, the superseding specification is only implementable in the canary channel (OpenChamber SDK `2.12.1-canary.20261225.71`), so per the naming convention, the original `modelselect-waits` spec should NOT be marked as outdated."

---

### Renamed (postfix removed - stable released):
- `persistent-model-routing-canary` → `modelselect-persistent-routing`
- `auto-decision-azure-vertex-canary` → `modelselect-azure-vertex-decision-route`

### Never marked outdated (superseding spec is canary-only):
- `modelselect-waits` → archived but not marked outdated (superseded by canary-only `modelselect-chain-failover-optimization-canary`)

### New specs proposed for future implementation:
- `modelselect-model-type-task-compatibility-canary` (canary-only)
- `modelselect-enhanced-plugin-session-management-canary` (canary-only)
- `modelselect-gateway-protocol-integration` (stable-compatible, no *-canary* postfix)