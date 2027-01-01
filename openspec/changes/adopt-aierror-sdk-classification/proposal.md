# Proposal

## Why

OpenCode v2.6.5 consolidates SDK errors under `AIError.*` and tightens AI SDK types (`LanguageModel` type-only, `ai.text` plain input, `TextPart.make` object, string tool results default to text). Modelselect's failover/refusal classification currently keys off legacy shapes and ad-hoc message parsing, which risks misclassification or missed handling on the new SDK.

## What Changes

- Map `AIError.*` categories to modelselect failover reasons (rate-limit, paid-limit, refusal, invalid-request, transient, timeout) without changing user-visible routing semantics.
- Update SDK type usage to the v2.6.5 contracts where the plugin touches AI SDK surfaces.
- Keep compatibility fallback for older/unknown error shapes.
- Add tests for AIError-driven classification and no-regression on existing refusal/quota cases.

## Minimum OpenChamber SDK version

- Stable: `@openchamber/sdk` `>=2.12.1`.

## Capabilities

### New Capabilities

- `aierror-sdk-classification`: failover classification understands consolidated `AIError.*` results.

### Modified Capabilities

- `structured-refusal-classification`: explicit/refusal handling accepts AIError-carried refusal signals.

## Impact

- `plugin/src/` error classification / failover paths.
- Tests under `plugin/test/` and sim failover scenarios.

## Out of Scope

- UI error rendering.
- Changing retry budgets or candidate ordering.
