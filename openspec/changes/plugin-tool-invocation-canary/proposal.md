# Proposal

## Why

The OpenCode `v2.4.3` changelog (shipped on the current `2.8.2-canary` line)
announces that extensions' tools can now invoke other registered tools through
`context.tool.call(name, input)`, preserving input validation, hooks and
permission checks. The modelselect plugin currently exposes model-picking tools
to the agent but has no contract for tool-to-tool invocation, so a routed or
meta tool cannot chain another registered tool without the host inventing its own
dispatch path.

## What Changes

- Define how a plugin tool's context exposes `tool.call` for invoking another
  registered tool.
- Specify that nested calls preserve input validation, hooks and permission
  checks, and how errors propagate.
- Keep the lead agreement and failover flows unchanged by routing nested calls
  through the same validation path.

## Out of Scope

- Changing the host's permission UI.
- Tool results that require human input mid-call.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.8.2-canary.20261130.37`.
- Stable: OpenChamber `>=2.8.2`.

## Capabilities

### New Capabilities

- `plugin-tool-invocation`: defines how plugin tools invoke other registered tools
  through `context.tool.call`.

### Modified Capabilities

(none)

## Impact

- `plugin/src/` tool context and dispatch paths.
- `openchamber-modelselect/` tool manifests that expose chaining.
