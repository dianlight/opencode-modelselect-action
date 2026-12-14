# Tasks

> **Superseded (2026-12-14):** tasks moved to
> `waiting-on-reason-host-signals` (host `waitingOn` ingestion, 2.10 payload
> verification, starting/idle-stopped sim scenarios). Do not check these off
> here; archive this change only together with that change.

## 1. Lifecycle contract

- [ ] 1.1 Add a sim scenario with a starting agent process and verify the wait reads pending, not failed

## 2. Idle-stop resolution

- [ ] 2.1 Add a sim scenario where a subagent process stops idle and verify the parent wait resolves

## 3. Documentation

- [ ] 3.1 Document the lifecycle states in the extension README and verify the agent-owned model rules still hold across restarts
