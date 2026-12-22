# Design

## Context

`secret-in-memory-execution` already runs secret-dependent commands with
secrets in memory when the host supports it. The JEV token is still persisted
write-only in the managed config, and OpenChamber 2.11.1 adds machine-hub
request answering on paired machines: the answer is decrypted only by the
machine that asked. See `proposal.md`.

## Goals / Non-Goals

**Goals:**
- On paired machines, request the secret instead of persisting it.
- Keep unattended runs working with the persisted fallback.

**Non-Goals:**
- Changing JEV scoring.
- Storing secrets in extension settings.

## Decisions

- **Hub request when offered.** Feature-detect the machine hub in the service;
  when present, open the request and receive the answer in memory.
- **Environment handoff only.** Pass the answer through the spawned command's
  environment, never argv or a file: argv is visible in process lists and files
  outlive the run. Alternative: argv (rejected for that reason).
- **Precedence: hub > persisted write-only token > environment.** The
  persisted token remains for unattended runs, which cannot answer a prompt.
- **Redact at the boundary.** The service never writes the value to status,
  logs or config; errors carry a reason, not the secret.

## Risks / Trade-offs

- [Unattended run blocked on a prompt] → request timeout, then fall back to the
  persisted token.
- [Machine not paired] → no hub; the existing path is unchanged.
- [Secret in a crash report] → env-only handoff plus an explicit redaction test.
