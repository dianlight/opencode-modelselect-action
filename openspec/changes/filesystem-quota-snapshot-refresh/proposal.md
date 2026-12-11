# Proposal

## Why

The status view explains Go allowances in several places, while quota data comes
from a plugin-owned snapshot and a live Go probe. Users can see the same dollar
allowance described as a token budget, and the service keeps more adapter text
than the quota provider needs.

## What Changes

- Define one canonical Go allowance payload: live Go meters when a host key is
  present, otherwise the plugin snapshot.
- Render the shared-dollar meaning once from that payload and remove duplicate
  explanatory strings from rows and tooltips.
- Keep snapshot writes owned by the plugin and live reads owned by the service.
- Refresh the provider payload on host wakes without starting a service timer.

## Minimum OpenChamber SDK version

- Canary: `none (no new host surface)`.
- Stable: OpenChamber `>=2.8.1`.

## Capabilities

### New Capabilities

- `filesystem-quota-snapshot-refresh`: one canonical quota payload from the
  plugin snapshot and live Go meters.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/quota.js`, `view.js`, `main.js`, tests and
  README.
- Existing `contributes.quota` provider contract stays unchanged.

## Out of Scope

- Changing quota provider credentials.
- Adding provider usage scraping.
- Changing status row order or icon names.
