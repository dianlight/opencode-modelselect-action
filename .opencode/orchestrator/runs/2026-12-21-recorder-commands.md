# run: recorder-commands   status: active
request: Add /modelselect recorder start/pick/done commands that record usage of any selected model and propose a provisional config/model-scores.yaml entry — acceptance: start prints unscored routable candidates, pick pins and records, done writes+prints a provisional YAML draft, sim+tests green
base: main @ 38932178bf9884eee76eba4f43aa6b8a48dfd6a7
| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cand-helper | implementation | pending | normal | session-default |  |  |  | 0 |  |
| ledger-writer | implementation | pending | normal | session-default |  |  |  | 0 |  |
| recorder-cmds | implementation | complex | session-default |  |  |  | 0 | cand-helper,ledger-writer |
| recorder-sim | verification | normal | session-default |  |  |  | 0 | recorder-cmds |
| recorder-docs | implementation | normal | session-default |  |  |  | 0 | recorder-cmds |
## Decisions
- 2026-12-21: commands-only (no virtual anchor) — user chose; smaller scope, records any active model, no dispatch risk.
- 2026-12-21: provisional numeric scores allowed in draft, marked provisional, never auto-applied (Secondary Source Protocol).
- 2026-12-21: base tree has pre-existing uncommitted changes in core/failover.js, core/free-quota.js, plugin/src/proxy.js, plugin/src/shared/select.js, plugin/src/v2.js — user chose to keep them; integration may need conflict resolution.
## Findings & risks
- No model pools configured → session-default model for all sub-agents.
- Dirty base tree means worktrees branch from clean HEAD; merges may conflict on v2.js/select.js.