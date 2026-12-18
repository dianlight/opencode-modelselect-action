# Tasks

- [x] Add `model_types` to existing task types in `config/task-types.yaml`.
- [x] Add ten new specialized task types (`tts`, `speech`, `embedding`, `music`,
      `decision`, `router`, `tool-call`, `image`, `video`, `transcription`).
- [x] Derive and store normalized `model_types` per model in maintenance and
      `data/model-registry-v2.json`.
- [x] Add model-type normalization and gate to `core/catalog.js` and
      `core/chain.js`.
- [x] Vendor the updated core into `github-action/src/shared/core/` and
      `plugin/src/shared/core/`.
- [x] Register ten new virtual anchors in `plugin/src/v2.js`.
- [x] Map virtual anchors to task types in `taskTypeForVirtualId`.
- [x] Add proxy pass-through handling in `plugin/src/proxy.js`.
- [x] Update task-type inference in `plugin/src/shared/detect.js`.
- [x] Update Jev fallback criteria in `plugin/src/shared/jev.js`.
- [x] Update `docs/routing-flow.md`.
- [x] Update `plugin/README.md` and `openchamber-modelselect/README.md`.
- [x] Update `AGENTS.md` and `SCOPE.md` product-scope voice rule exception.
- [x] Add OpenSpec change `model-type-task-compatibility`.
