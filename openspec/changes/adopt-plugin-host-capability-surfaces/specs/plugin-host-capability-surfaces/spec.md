# plugin-host-capability-surfaces Specification

## Purpose

Adopt OpenCode v2.6.5 plugin-host capability surfaces so modelselect uses host-provided contracts instead of local workarounds.

## Requirements

### Requirement: Host capability detection

The plugin SHALL detect host-provided `fetch`, `password`, `cors`, `workspace`, and `imageResizer` capabilities at runtime and MUST fall back to existing behavior when a capability is absent.

#### Scenario: Host provides fetch

- **WHEN** the plugin host exposes a `fetch` capability
- **THEN** proxy/plugin network calls use the host `fetch`
- **AND** no local fetch workaround is required

#### Scenario: Capability absent

- **WHEN** a host capability is not exposed
- **THEN** the previous fallback path is used
- **AND** routing behavior remains unchanged

### Requirement: No UI-only coupling

The integration SHALL NOT depend on desktop/TUI-only UI surfaces and MUST work for headless plugin/runtime usage.

#### Scenario: Headless runtime

- **WHEN** the plugin runs without desktop UI
- **THEN** host capability adoption still works
- **AND** no UI dependency is introduced
