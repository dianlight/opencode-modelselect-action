# Tasks

## 1. Task types

- [ ] 1.1 Add `model_types` to existing task types in `config/task-types.yaml`.
- [ ] 1.2 Add ten new specialized task types (`tts`, `speech`, `embedding`, `music`,
      `decision`, `router`, `tool-call`, `image`, `video`, `transcription`).

## 2. Maintenance & data

- [ ] 2.1 Derive and store normalized `model_types` per model in maintenance and
      `data/model-registry-v2.json`.

## 3. Core

- [ ] 3.1 Add model-type normalization and gate to `core/catalog.js` and
      `core/chain.js`.
- [ ] 3.2 Vendor the updated core into `github-action/src/shared/core/` and
      `plugin/src/shared/core/`.

## 4. Plugin

- [ ] 4.1 Register ten new virtual anchors in `plugin/src/v2.js`.
- [ ] 4.2 Map virtual anchors to task types in `taskTypeForVirtualId`.
- [ ] 4.3 Add proxy pass-through handling in `plugin/src/proxy.js`.
- [ ] 4.4 Update task-type inference in `plugin/src/shared/detect.js`.
- [ ] 4.5 Update Jev fallback criteria in `plugin/src/shared/jev.js`.

## 5. Docs

- [ ] 5.1 Update `docs/routing-flow.md`.
- [ ] 5.2 Update `plugin/README.md` and `openchamber-modelselect/README.md`.
- [ ] 5.3 Update `AGENTS.md` and `SCOPE.md` product-scope voice rule exception.

## 6. OpenSpec

- [ ] 6.1 Add OpenSpec change `model-type-task-compatibility`.

## 7. Verification

- [ ] 7.1 Rebuild `openchamber-modelselect/{service,panel,background}/main.js`.
- [ ] 7.2 Run `bun run check`.
- [ ] 7.3 Run `bun run test`.
- [ ] 7.4 Run `npm run sim`.
- [ ] 7.5 Run `mise run lint-python`.
- [ ] 7.6 Run `PATH=... mise run lint-yaml`.
