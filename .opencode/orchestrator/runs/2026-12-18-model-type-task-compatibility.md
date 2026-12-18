# run: model-type-task-compatibility   status: active
request: Aggiungere model type, task type specifici e virtual model auto-* dedicati — acceptance: anagrafica derivata dalle sorgenti, compatibilità rigorosa con gate di protocollo, nuovi task type e anchor ibridi proxy/nativo, docs/sim aggiornati, build+test+sim verdi
base: main @ a945d143473109b1434e8a4121eb46af285f511a

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| research-wire | research | pending | normal | session-default | - | - | - | 0 | - |
| explore-touchpoints | research | pending | normal | session-default | - | - | - | 0 | - |
| config-maintenance | implementation | pending | complex | session-default | - | - | - | 0 | explore-touchpoints |
| core-compat | implementation | pending | complex | session-default | - | - | - | 0 | explore-touchpoints |
| plugin-virtual | implementation | pending | complex | session-default | - | - | - | 0 | config-maintenance, core-compat, research-wire |
| extension-view | implementation | pending | normal | session-default | - | - | - | 0 | plugin-virtual |
| docs-scope | implementation | pending | normal | session-default | - | - | - | 0 | plugin-virtual |
| sim-scenarios | implementation | pending | normal | session-default | - | - | - | 0 | extension-view, docs-scope |
| verify-e2e | verification | pending | complex | session-default | - | - | - | 0 | sim-scenarios |

## Decisions
- 2026-12-18: anagrafica derivata automaticamente da `type`/`modalities`/`capabilities` delle API Zen/Go e models.dev già salvate in `data/`; override curati solo per router, music e casi ambigui speech/tts. (Rejected: anagrafica interamente manuale.)
- 2026-12-18: `code` non è un model type (nessun campo nativo nelle sorgenti) — direttiva dell'utente; il task `code` resta e usa text/reasoning/tool-call.
- 2026-12-18: compatibilità come filtro rigoroso a generazione e runtime, con gate protocollo che esclude partner `custom` dalle chain rosetta (causa dei log `unsupported target custom`).
- 2026-12-18: aggiunti image, video, transcription all'anagrafica su richiesta dell'utente.
- 2026-12-18: meccanismo ibrido approvato — proxy pass-through per embeddings/speech/transcriptions/images/videos, SDK nativo per systemone (decision) e live (realtime/speech).
- 2026-12-18: nessun pool di modelli in `.opencode/orchestrator.md` o `~/.config/opencode/orchestrator.md` → tutti i subagent usano il modello di sessione, senza `model` esplicito.

## Findings & risks
- Verificare quali package SDK OpenCode accetta per endpoint non-chat e se il provider virtuale può esporre modelli non-testo (task `research-wire`).
- Il proxy esiste oggi solo per protocolli testuali: i corpi binari vanno inoltrati come byte senza ispezione (task `plugin-virtual`).
- Core vendored e bundle extension sono artefatti commessi: ogni cambio richiede `mise run build-core` e rebuild `bun run build` (learnings 2026-12-13).
- Reviewer senza shell: il gate deve essere eseguito dall'orchestratore con `node --test`, `npm run sim`, `mise run build-core-check` (learnings 2026-09-24, 2026-12-13).
