# Proposal

## Why

OpenCode 2.6.4 sets non-interactive environment defaults (`TERM=dumb`, `NO_COLOR=1`, `COLORTERM=""`, `cat` pagers, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=false`, `GIT_SEQUENCE_EDITOR=false`, `DEBIAN_FRONTEND=noninteractive`, quiet Cargo/pip flags) for pipe-backed shell commands; interactive PTYs remain unchanged and hooks or inline variables still override them. This prevents interactive prompts from interfering with automated runs and CI pipelines.

## What Changes

- Apply non-interactive environment defaults for pipe-backed shell commands in the shell tool and automation scheduler.
- Honor existing `TERM`, `NO_COLOR`, and `COLORTERM` settings when a PTY is detected, so interactive use cases are not affected.
- Add config `tool_output.env_defaults` to opt out per-location if needed.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.0`.
- Stable: `@openchamber/sdk` `>=2.11.0`.

## Capabilities

### Modified Capabilities

- `tools.shell`: shell tool applies non-interactive env defaults on pipe-backed commands.
- `automation.scheduler`: scheduler respects env defaults and does not trigger interactive prompts.

## Impact

- `plugin/src/`, `openchamber-modelselect/service/src/`, CI pipelines.

## Out of Scope

- Interactive PTY behavior (unchanged).
- Shell hook customization (existing mechanisms preserved).
