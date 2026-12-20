# Tasks

## 1. Deprecation marking (code + docs)

- [x] 1.1 Append "(deprecated)" to the display name of `auto-free-first` and `auto-go-first` in `registerVirtual` in `plugin/src/v2.js` and verify the picker shows the deprecated label
- [x] 1.2 Add a per-session deprecation warning when routing through either anchor and verify the warning fires once per session
- [x] 1.3 Update `plugin/README.md` to mark both anchors as deprecated with migration guidance and verify the docs render correctly
- [x] 1.4 Update `docs/routing-flow.md` to note deprecation and verify the file is consistent
- [x] 1.5 Update `openchamber-modelselect/README.md` to mark both anchors as deprecated and verify the docs render correctly

## 2. Removal and cleanup (follow-up change)

- [ ] 2.1 Remove `VIRTUAL_FREE` and `VIRTUAL_GO` constants and their entries from `VIRTUAL_MODELS` in `plugin/src/v2.js` and verify tests pass
- [ ] 2.2 Remove preference pinning for both anchors in `preferenceForVirtualId` and verify routing still works for `auto-rosetta`
- [ ] 2.3 Remove both anchors from `registerVirtual` model list and verify registration succeeds
- [ ] 2.4 Update `openchamber-modelselect/service/src/chain.js` to remove anchor-preference handling and verify chain preview works
- [ ] 2.5 Remove all references in `.openchamber/workflows/*.js` and verify workflows still run
- [ ] 2.6 Remove all references in `sim/scenarios/` and `sim/fuzz/` and verify sim passes
- [ ] 2.7 Remove all references in `plugin/test/` and verify tests pass
- [ ] 2.8 Update `AGENTS.md` and `CHANGELOG.md` to remove anchor references and verify docs are consistent
- [ ] 2.9 Run `node --check plugin/src/v2.js` and `npm test` to verify no regressions

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.