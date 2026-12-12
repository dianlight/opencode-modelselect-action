# Tasks

## 1. Request normalization

- [ ] 1.1 Add a small helper in `plugin/src/proxy.js` that drops non-string `provider` fields and preserves string values, and verify a unit test covers string/object/array/number/absent cases.
- [ ] 1.2 Apply the helper in the forwarded request-body rewrite path before upstream fetch (including translated/passthrough paths as applicable), and verify an integration-style proxy test forwards no non-string `provider`.

## 2. Regression coverage

- [ ] 2.1 Add a sim or replay fixture with an OpenAI-compatible request containing a non-string `provider` setting, and verify `npm run sim` passes.
- [ ] 2.2 Run `node --check plugin/src/proxy.js` and `npm test`; verify both pass.
