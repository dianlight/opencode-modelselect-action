# run: review-suggestions   status: done
request: Address the 25 code-review suggestions across 5 subprojects — acceptance: 16 approved items implemented + tested, 9 design/openspec items delivered as detailed designs (plugin P3 as OpenSpec change), one serial subagent per subproject, 5 lanes in parallel
base: main @ 7fc60a73b94da853bfb9e5c8e19074d779807363
note: main checkout has pre-existing dirty sim/report/* (4 files) and untracked openspec/changes/remove-v1-select-model-action-and-legacy-workarounds/ — left untouched; integration happens in an integration worktree from base SHA

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | implementation | done | normal | default | ses_d58dd6ccaffeXikvSNFvWoFrsr | review-plugin | 637d2b148f52ce3e4c6d532eecda0b9b2b07dd88 | 1 | |
| P2 | implementation | done | normal | default | ses_d58d19750ffef2uF4SiOoU9C0p | review-plugin | 597db74bfd1222062e71e6f7762d41e495c2944a | 1 | P1 |
| P3 | implementation | done | normal | default | ses_d58cde9dfffeOO0RA7QiDfnVKi | review-plugin | e4d6fb59a41fb31ada2bdce8f11fb96b770ed502 | 1 | P2 |
| P4 | implementation | done | normal | default | ses_d58c0543cffeIktjrRWiT8TZgu | review-plugin | 4c9944b955a4dc618c7917f70a7acc06d1419d69 | 1 | P3 |
| P5 | research | done | normal | default | ses_d58a3fd33ffeTkmBhb7DVHmaTk | review-plugin | — (design only) | 1 | P4 |
| E1 | research | done | normal | default | ses_d58dd28b9ffeKQC1l8rtKlDzP5 | review-extension | — (design only) | 1 | |
| E2 | implementation | done | normal | default | ses_d58cb2122ffegzCU9kfAADD2jO | review-extension | c88c017b301d8d255ddcf40abb99b41721d5422a | 1 | E1 |
| E3 | implementation | done | normal | default | ses_d58c01673ffe14NgHas7CF9RKS | review-extension | 9ec5757 | 1 | E2 |
| E4 | research | done | normal | default | ses_d58b4218cffexyjt3mRwHpFgi0 | review-extension | — (design only) | 1 | E3 |
| E5 | implementation | done | normal | default | ses_d58af305effejPHEJ72KO6mBcf | review-extension | 42df113 | 1 | E4 |
| A1 | implementation | done | normal | default | ses_d58dcf6ebffeSrVIui2fHg5Sqy | review-v1action | 66807163de6a2428046aec153ed22542bf3fac4e | 1 | |
| A2 | implementation | done | normal | default | ses_d58cdac9cffeFcKd9fCtulol0C | review-v1action | 4e096344b15c09458b91723cd1465ef4a9efa9bb | 3 | A1 |
| A3 | research | done | normal | default | ses_d58a5fd43ffeogI1l1FOLFJWM5 | review-v1action | — (design only) | 1 | A2 |
| A4 | implementation | done | normal | default | ses_d589decafffei5V7bCZvfu7k7o | review-v1action | 4b799e6 | 1 | A3 |
| A5 | implementation | done | normal | default | ses_d588348e3ffeh7GcpMLUrPrcwy | review-v1action | 4e096344b15c09458b91723cd1465ef4a9efa9bb | 3 | A4 |
| B1 | research | done | normal | default | ses_d58dcc4d3ffe0vVksieq3z7NuX | review-v2action | — (design only) | 1 | |
| B2 | research | done | normal | default | ses_d58d88b5effePTUS6pIYHQmo2W | review-v2action | — (design only) | 1 | B1 |
| B3 | research | done | normal | default | ses_d58d5d319ffeq7fWnaDk992CAt | review-v2action | — (design only) | 1 | B2 |
| B4 | implementation | done | normal | default | ses_d58d10d4affedT6KbIjifEOj7m | review-v2action | e5ddb19cc0099af209f0943352e0a0b0cef65414 | 2 | B3 |
| B5 | research | done | normal | default | ses_d58c69744ffeoVN1sr2s8QezTo | review-v2action | — (design only) | 1 | B4 |
| C1 | implementation | done | normal | default | ses_d58dc91d7ffe3FvLwqqdo5IO6h | review-core | bc42984 | 1 | |
| C2 | implementation | done | normal | default | ses_d58d15134ffepdau7jzuJSIbPY | review-core | 6b47e0b9099644e1a6a6ac95002a3226634a6785 | 1 | C1 |
| C3 | implementation | done | normal | default | ses_d58b8f2acffeFnujy1ml7Ffjz6 | review-core | f4e60fcb2bb751c44178c4d630a31ee9131379ed | 1 | C2 |
| C4 | implementation | done | normal | default | ses_d58abfbdfffecVDIj5OdfpG72n | review-core | a9fb0d2 | 1 | C3 |
| C5 | implementation | done | normal | default | ses_d5897d9c7ffeHCIi6zygpK9nI7 | review-core | 30fb56457efc57d19e5f7849de9ef8a1cc672172 | 1 | C4 |

## Decisions
- 2026-12-24: 16 items marked ok/Correct/Do it → implement + focused tests; 8 detail items → detailed design only; plugin P3 → full OpenSpec change (user answers).
- 2026-12-24: 5 serial lanes (plugin, extension, v1 action, v2 action, core), 1 active subagent per lane at a time, 5 lanes in parallel (user request).
- 2026-12-24: no `.opencode/orchestrator.md` model pools → session-default model everywhere; no explicit `model` on subagents.
- 2026-12-24: base checkout dirty from generated sim reports + prior OpenSpec change → integrate into an integration worktree off base SHA, never touch main checkout.

## Integration
- Integration branch `integration/review-suggestions` @ `dd36f7b5ed4015632dd68359e15e9195a421a6c9` (verified `6ccffc13`, simplification `dd36f7b5`).
- Gates at final commit: `mise run build-core-check`, `npm test` (162), `npm run sim` (182/182), `bun run check`/`test` (183)/`check:stale`, `mise run lint-yaml`/`lint-python`, `node --check` on both actions — all pass.
- Review round-trips: v1 lane 2 rounds (A5 probe-map keying + A2 redirect bypass, then 2 integration sim regressions); v2 lane 1 round (B4 `isExecTimeout` killed/signal detection); plugin/extension/core lanes clean on first review; simplification clean on first review.
- Detailed designs delivered in chat only (no repo files): P5, E1, E4, A3, B1, B2, B3, B5. OpenSpec change committed: `openspec/changes/proxy-ephemeral-server-origin-validation/`.
- Main checkout left untouched; after run start, `main` advanced from base `7fc60a7` to `e3084fb` via 3 concurrent OpenSpec doc commits, and the checkout has uncommitted changes (`README.md`, `docs/providers.md`, `docs/banner.svg`, `docs/status.md`, `plugin/src/shared/auth.js`, `plugin/src/v2.js`, `scripts/build-core.js`, `plugin/test/auth-tokenforprovider.test.js`, `openspec/changes/remove-v1-select-model-action-and-legacy-workarounds/`). None were discarded; user should reconcile before merging `integration/review-suggestions` (built from `7fc60a7`, validated at `dd36f7b5`).

## Findings & risks
- Core lane changes require `mise run build-core` + commit regenerated `github-action/src/shared/core/` and `plugin/src/shared/core/`, plus extension bundle rebuild (`bun install && bun run build`); bundle conflicts at integration resolved by one deterministic rebuild on merged snapshot.
- No model pools configured; free-tier subagents can die with stream errors — resume same sessionID with step-by-step git checkpoints.
