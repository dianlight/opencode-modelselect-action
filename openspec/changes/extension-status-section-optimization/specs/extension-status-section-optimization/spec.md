# extension-status-section-optimization

## Requirements

### Requirement: Canary update and routing status

The status section SHALL display OpenChamber update availability and release
notes on canary builds, and SHALL show the active virtual anchor with its
resolved concrete model.

#### Scenario: Canary build with update available

- **GIVEN** the extension runs on an OpenChamber canary build with an update
  available
- **WHEN** the status section renders
- **THEN** it shows the update availability and a link to release notes

#### Scenario: Active model routing

- **GIVEN** a virtual anchor is active
- **WHEN** the status section renders
- **THEN** it displays the anchor name and the resolved concrete model
