# run: model-type-followups   status: active
request: Implementare i follow-up non bloccanti della run precedente — acceptance: OpenSpec tasks formato standard, icone model type nel panel, test status-view parametrizzato, naming _TYPE_MAP chiarito
base: main @ c80eb023d982896bd28cba1a187ef2e9bf47a1ef

| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| followups | implementation | pending | normal | session-default | - | - | - | 0 | - |

## Decisions
- 2026-12-18: follow-up unico su main (nessun worktree separato) — modifiche piccole e disgiunte, review + commit diretti.

## Findings & risks
- rebuild bundle extension richiesto dopo modifica panel/src/dom.js.
