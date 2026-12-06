# sdk-surface-parity Specification

## MODIFIED Requirements

### Requirement: Stable parity

The extension SHALL declare and verify parity with the stable 2.9.0 SDK surface.

#### Scenario: Supported version
- **WHEN** the host runs OpenChamber 2.9.0 or newer
- **THEN** the declared SDK floor is satisfied and the manifest validates

#### Scenario: Older host
- **WHEN** the host runs below 2.9.0
- **THEN** the manifest reports an unsupported engine version
