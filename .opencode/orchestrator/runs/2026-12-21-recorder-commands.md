# run: recorder-commands   status: done
request: Add /modelselect recorder start/pick/done commands that record usage of any selected model and propose a provisional config/model-scores.yaml entry — acceptance: start prints unscored routable candidates, pick pins and records, done writes+prints a provisional YAML draft, sim+tests green
base: main @ 38932178bf9884eee76eba4f43aa6b8a48dfd6a7
| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cand-helper | implementation | done | normal | session-default | ses_d6780be2bffexsxnzF4WTDr0fs | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/rec-cand / feature/rec-cand | 4edb2f8ceebf9052b6637732a42daafe79efdfda | 3 |  |
| ledger-writer | implementation | done | normal | session-default | ses_d6780265affeAlBnVU7lHF69zK | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/rec-ledger / feature/rec-ledger | dac2f8e3d2c13fd11f175fcf7ec2dd54d4a0e128 | 1 |  |
| recorder-cmds | implementation | done | complex | session-default | ses_d67747d3bffeXlh01lsH2E2SqG | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/rec-cmds / feature/rec-cmds | ac108b55fa613ef0f76d2e5e9b6efa6598018dd6 | 3 | cand-helper,ledger-writer |
| recorder-sim | verification | done | normal | session-default | ses_d676386ceffesIjLxm0ZeI719B | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/rec-sim / feature/rec-sim | f51ce7dd8eb1ed71a4ead227f6bb9f9be774d761 | 3 | recorder-cmds |
| recorder-docs | implementation | done | normal | session-default | ses_d67635925ffeR85Tma8YFn2Bar | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/rec-docs / feature/rec-docs | b6cd79ff676c6f9cc2e8a4d41a3304a362df3397 | 0 | recorder-cmds |
## Decisions
- 2026-12-21: commands-only (no virtual anchor) — user chose; smaller scope, records any active model, no dispatch risk.
- 2026-12-21: provisional numeric scores allowed in draft, marked provisional, never auto-applied (Secondary Source Protocol).
- 2026-12-21: base tree has pre-existing uncommitted changes in core/failover.js, core/free-quota.js, plugin/src/proxy.js, plugin/src/shared/select.js, plugin/src/v2.js — user chose to keep them; integration may need conflict resolution.
- 2026-12-21: cand-helper needed 2 rework rounds + one final trivial falsy-availability fix (no stronger model pool configured, used session default); keep this within limits as an escalated final round.
- 2026-12-21: recorder-cmds reworked 3 times (object→ref mapping, config shape, attribution, retry flag, notes) — final review clean; validated snapshot must include merged cand-helper fix.
Integration: main @ e04837285f4cd55a1898dc513f33817baee6cc2f; simplification commit 42e3cdd5602484a4f7382013efdf9c4ee27994da.
Final verification: plugin 559/559, sim 172/172, action 131/131.
## Findings & risks
- No model pools configured → session-default model for all sub-agents.
- Dirty base tree means worktrees branch from clean HEAD; merges may conflict on v2.js/select.js.