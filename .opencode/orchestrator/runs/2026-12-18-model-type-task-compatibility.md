# run: model-type-task-compatibility   status: done
request: Aggiungere model type, task type specifici e virtual model auto-* dedicati — acceptance: anagrafica derivata dalle sorgenti, compatibilità rigorosa con gate di protocollo, nuovi task type e anchor ibridi proxy/nativo, docs/sim aggiornati, build+test+sim verdi
base: main @ a945d143473109b1434e8a4121eb46af285f511a

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| research-wire | research | working | normal | session-default | ses_d76188170ffeZD1nJbGCR4WpEi | - | - | 0 | - |
| explore-touchpoints | research | working | normal | session-default | ses_d7618816affebOR3CWo8NT67NN | - | - | 0 | - |
| config-maintenance | implementation | done | complex | session-default | ses_d761548d8ffekK6aXaoNzD7Q16 | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-config @ feature/model-type-config | 2131cee | 1 | explore-touchpoints |
| core-compat | implementation | done | complex | session-default | ses_d761548d7ffe8OKvLgFO16M4zV | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-core @ feature/model-type-core | 2a06fec | 1 | explore-touchpoints |
| research-wire | research | done | normal | session-default | ses_d76188170ffeZD1nJbGCR4WpEi | - | - | 0 | - |
| plugin-virtual | implementation | done | complex | session-default | ses_d76073021ffejDx0bJHbIesN20 | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-plugin @ feature/model-type-plugin | 2a8a9a1 | 1 | config-maintenance, core-compat, research-wire |
| extension-view | implementation | working | normal | session-default | ses_d75ff7208ffeer605FBeGR9R6J | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-extension @ feature/model-type-extension | - | 0 | plugin-virtual |
| docs-scope | implementation | working | normal | session-default | ses_d75ff7208ffd0UYG0HNin1PNEk | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-docs @ feature/model-type-docs | - | 0 | plugin-virtual |
| sim-scenarios | implementation | done | normal | session-default | ses_d75f6a852ffe6TEFX7aOg77V1Y | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/model-type-sim @ feature/model-type-sim | a59a71e | 1 | extension-view, docs-scope |
| verify-e2e | verification | done | complex | session-default | ses_d75f22430ffey5aXIym9Ke1P7e | /tmp/scratchpad/verify-e2e @ 07f4f78 | 07f4f78 | 0 | sim-scenarios |

## Decisions
- 2026-12-18: anagrafica derivata automaticamente da `type`/`modalities`/`capabilities` delle API Zen/Go e models.dev già salvate in `data/`; override curati solo per router, music e casi ambigui speech/tts. (Rejected: anagrafica interamente manuale.)
- 2026-12-18: `code` non è un model type (nessun campo nativo nelle sorgenti) — direttiva dell'utente; il task `code` resta e usa text/reasoning/tool-call.
- 2026-12-18: compatibilità come filtro rigoroso a generazione e runtime, con gate protocollo che esclude partner `custom` dalle chain rosetta (causa dei log `unsupported target custom`).
- 2026-12-18: aggiunti image, video, transcription all'anagrafica su richiesta dell'utente.
- 2026-12-18: meccanismo ibrido approvato — proxy pass-through per embeddings/speech/transcriptions/images/videos, SDK nativo per systemone (decision) e live (realtime/speech).
- 2026-12-18: nessun pool di modelli in `.opencode/orchestrator.md` o `~/.config/opencode/orchestrator.md` → tutti i subagent usano il modello di sessione, senza `model` esplicito.

## Findings & risks
- Ricerca wire (research-wire) completata: proxy pass-through per embeddings/speech/transcriptions/images/videos (corpi binari, multipart, header-derived virtual id, no terminal injection per non-chat); SDK nativo per systemone (decision) e live. Non-chat non compaiono nel picker di sessione: raggiungibili solo via `provider.<kind>()` o tool generate_*. `music`, `router`, `tool-call` non sono kind OpenCode; `embedding` non ha superficie built-in.
- Chiarimento utente su anchor: speech=tts (entrambi kind=speech, no realtime), music=proxy pass-through, router/tool-call=chat, embedding=sì, realtime rinviato. Totale anchor 10, virtual models registrati 14.
- Mappa touchpoint (explore): `plugin/src/shared/detect.js` TASK_TYPES ha già 14 voci e manca `web-search`; `jev.js` FALLBACK_JEV_CRITERIA anche. `core/routing.js:160` VIRTUAL_ID_RE non include nemmeno `auto-rosetta`: aggiungere tutti i 10 anchor nuovi + rosetta.
- `plugin/test/virtual.test.js:228` richiede `models.length === 4` e `sim/scenarios/plugin/virtual-provider-registered.cjs:12` richiede `virtualCount: 4`: passare a 14.
- I nuovi task (embedding, decision, image, video, tts, speech, music, transcription, router, tool-call) non hanno score LiveBench: `generate_model_config()` oggi omette i task senza modelli scoreggevoli — va estesa per pubblicarli con ranking basato sul tipo, altrimenti `tests/test_maintenance.py:1061-1079` (uguaglianza insiemi YAML/config) fallisce.
- `scripts/opencode_maintenance.py:3203-3214` `NON_AGENTIC_TYPES` è un allowlist esplicita: aggiungere i nuovi tipi non-agentic per evitare audit di coverage inutili.
- Baseline verde su `main @ a945d14`: `npm test` 107 pass, `node --test plugin/test/` 515 pass, `mise run lint-python` OK, `mise run build-core-check` 12 file x 2 in sync, `npm run sim` 164/164, extension `bun run check` + `bun run test` 163 pass.
- `mise run lint-yaml` usa uno shim uv rotto che precede quello mise nel PATH. Lavoraround verificato: `PATH="$HOME/.local/share/mise/shims:$PATH" mise run lint-yaml` (esce con warning di lunghezza preesistenti, nessun errore). Usare questa forma per il gate.
- Verificare quali package SDK OpenCode accetta per endpoint non-chat e se il provider virtuale può esporre modelli non-testo (task `research-wire`).
- Il proxy esiste oggi solo per protocolli testuali: i corpi binari vanno inoltrati come byte senza ispezione (task `plugin-virtual`).
- Core vendored e bundle extension sono artefatti commessi: ogni cambio richiede `mise run build-core` e rebuild `bun run build` (learnings 2026-12-13).
- Reviewer senza shell: il gate deve essere eseguito dall'orchestratore con `node --test`, `npm run sim`, `mise run build-core-check` (learnings 2026-09-24, 2026-12-13).
