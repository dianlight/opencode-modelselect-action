# Proposal

## Why

OpenChamber 2.11.1 lets a paired machine answer a password or token request
from the hub, and only the machine that asked can decrypt the answer. The
extension currently persists JEV/secret tokens in the managed config
(write-only) and reloads to apply changes; on paired machines it can request
the secret through the host instead of storing it.

## What Changes

- Route password/token requests through the host's machine hub when the
  extension runs against a paired machine, handing the decrypted answer only to
  the command that needs it.
- Keep the persisted write-only fields as the fallback for older hosts and
  unattended runs.
- Document precedence: in-memory hub answer, then persisted token, then
  environment.

## Capabilities

### New Capabilities

- `secret-request-routing`: where a secret-dependent command gets its secret
  (hub answer or persisted token) and how long the value lives.

### Modified Capabilities

(none)

## Impact

- `openchamber-modelselect/service/src/`, `plugin/src/shared/jev.js`, tests.
- Extends `secret-in-memory-execution`; does not supersede it.

## Out of Scope

- Changing how JEV scores are computed.
- Storing secrets in the extension settings.

## Minimum OpenChamber SDK version

- Canary: `@openchamber/sdk` `2.11.1`.
- Stable: `@openchamber/sdk` `>=2.11.1`.
