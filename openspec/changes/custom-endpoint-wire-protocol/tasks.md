# Tasks

## 1. Config schema (maintenance)

- [ ] 1.1 Add `protocol` field to maintenance script output in
      `scripts/opencode_maintenance.py`: derive per model from provider
      `recommended_api`/`aisdk` metadata; `systemone` for decision models,
      `decisions` for OpenRouter decision models, `chat` default for
      OpenAI-compatible partners.
- [ ] 1.2 Regenerate `data/model-config.json` with `mise run maintenance` and
      commit the diff.

## 2. Core selection (core/ + vendored copies)

- [ ] 2.1 Add `protocol` to `core/registry.js` pool variants (carry from
      variant row).
- [ ] 2.2 Add `protocol` parameter to `core/chain.js` `buildChain` and
      `exclusionReason`: exclude candidates whose protocol is incompatible
      with the dispatch path (e.g. `decisions` on a chat path) with reason
      `protocol incompatible (<protocol>)`.
- [ ] 2.3 Rebuild vendored copies: `mise run build-core`, commit regenerated
      `plugin/src/shared/core/` and `github-action/src/shared/core/`.

## 3. Plugin routing (plugin/src/)

- [ ] 3.1 Add `protocolFor(config, model)` to `plugin/src/shared/select.js`,
      parallel to `endpointFor`, with provider-scoped → bare-id → normalized
      basename resolution, defaulting to `null`.
- [ ] 3.2 Update Rosetta eligibility filters (v2 and v1 paths in `select.js`)
      to use `protocolFor(...) ?? endpoint` instead of `endpointFor(...) ?? 'chat'`.
      Unknown protocol (`null`) → excluded as `unsupported protocol (unknown)`.
- [ ] 3.3 Update `plugin/src/shared/rosetta-translate.js`: `canTranslateTarget`
      and `normalizeTargetProtocol` accept `decisions`; `decisions` is
      non-translatable (passthrough only).
- [ ] 3.4 Update `plugin/src/proxy.js`: `isPassthroughPath` recognizes
      `/inference/custom`; `targetUpstreamPath` handles `decisions` (forward
      unchanged).
- [ ] 3.5 Update `plugin/src/v2.js`: `applyVirtualApi` uses protocol (not
      endpoint label) for dispatch package/base; `endpointRoutable` consults
      protocol for chat-capability.
- [ ] 3.6 Update `plugin/src/shared/select.js` `refinePickForRoute` to use
      protocol for rosetta refinement.

## 4. Docs and tests

- [ ] 4.1 Update `docs/routing-flow.md` with endpoint/protocol separation.
- [ ] 4.2 Update `plugin/README.md` and `AGENTS.md` with protocol field docs.
- [ ] 4.3 Add unit test for `protocolFor` resolution (canonical id, provider-scoped,
      unknown → null).
- [ ] 4.4 Add sim scenario: custom-endpoint chat-capable model is translatable
      by Rosetta when protocol is `chat`; custom-endpoint decisions model is
      excluded with reason `protocol incompatible (decisions)`.
- [ ] 4.5 Run `npm test` and `npm run sim`; commit.

## 5. Validation

- [ ] 5.1 `node --check` on changed JS files.
- [ ] 5.2 `mise run build-core-check` passes (no drift).
- [ ] 5.3 `bun run check` + `bun run test` in `openchamber-modelselect/` if
      extension bundles are affected.
