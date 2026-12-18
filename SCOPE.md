# SCOPE.md

What this project and each of its subprojects is for, and what it deliberately
is not. Every section is an ordered list: **1 is the defining purpose**, the
following items depend on it. The separate "Not in scope" list is as binding as
the numbered one.

This file complements [`AGENTS.md`](./AGENTS.md), the directive every session
reads first. AGENTS.md holds the rules, conventions and commands; SCOPE.md holds
the boundaries. When the two disagree, AGENTS.md wins and SCOPE.md is fixed.

## Whole project

The repository is a model-routing ecosystem for OpenCode: one central model
configuration, consumed by a CI action, a live session plugin and an
OpenChamber view.

1. Route OpenCode work to the right model for the task, tier and budget from a
   single central config (`data/model-config.json`, plus the v2 layer).
2. Make every consumer read that same config at runtime, so a model change
   propagates with no downstream edits and no sync.
3. Keep the model data current through the automated maintenance run, and
   commit the recomputed config instead of hand-editing it.
4. Deliver routing on all three surfaces: CI (GitHub Action), live sessions
   (plugin), and the OpenChamber view (extension).
5. Keep one implementation of routing decisions in `core/`, vendored
   identically into the action and the plugin.
6. Protect the contracts with unit tests and the component simulator.
7. Document ownership, flow and boundaries so every session knows which
   component owns what.

**Not in scope:** voice input, speech recognition or microphone capabilities; a general-purpose agent that
runs outside OpenCode; managing OpenCode itself; the removed `/oc` 6-process
pipeline; syncing workflow files downstream (`.github/sync.yml` has an empty
file list); storing credentials in the repository.

## Select Model Action (v1) — deprecated

Canonical code in `github-action/` (`src/index.js`, `test/`); the root
`action.yml` is a thin shim with identical inputs and outputs.

Deprecated: superseded by the v2 action. It stays for existing `@v1`
consumers and because the v2 action reuses its selection rules.

1. Preselect the OpenCode model for a `task-type` and `tier` before the
   OpenCode step runs.
2. Load the central config: the local `config-path` wins when present,
   otherwise fetch `config-url`; fail when neither works.
3. Match `task-type` case-insensitively against the config's task types.
4. Resolve `tier` (`go`, `free`, `auto`) with live quota probing,
   `auto-preference` ordering and the documented wait/poll inputs.
5. Enforce `max-cost` and the available-provider list when given.
6. Fail closed when nothing resolves, unless an explicit `fallback-model`
   was passed; never fall back silently.
7. Emit the outputs and a `::notice::`, and never log the token value.

**Not in scope:** running OpenCode itself; installing tooling; writing model
data; runtime retry or failover after selection (the v2 action and the plugin
own that).

## OpenCode + modelselect Action (v2)

Canonical code in `github-action-v2/`; the root `action-v2.yml` is a shim for
the same implementation.

1. Do in one step what the v1 pair did: install OpenCode 2, configure the
   bundled plugin, and run `opencode run` with the prompt.
2. Forward every routing and plugin option from the action inputs to the
   plugin configuration.
3. When `model` is empty, resolve it with the v1 select-model rules first,
   because the CLI validates the model before the plugin registers its
   virtual provider.
4. Leave runtime failover to the plugin: on a disabled, unavailable,
   exhausted or failing model it moves to the next chain candidate.
5. Write the caller's `permissions` and `websearch` settings into both the
   global and the project OpenCode config.

**Not in scope:** reimplementing routing (it delegates to the v1 rules and the
plugin); replacing the plugin's runtime decisions; inputs beyond the
documented ones.

## Modelselect Plugin

`plugin/` (`index.js` loading `src/v2.js`, `src/`, `test/`), published as
`@dianlight/opencode-modelselect-plugin`. OpenCode v2 only.

1. Route the model live inside an OpenCode session, using the best available
   model within the configured limits and managing errors transparently for
   the user.
2. Infer the task type from project signals, prompt text and agent tag, with
   a pinned override and a default when nothing matches.
3. Expose the `modelselect/auto-*` virtual anchors and the `/modelselect`
   command.
4. Resolve the token from the documented sources without ever logging it.
5. Fail over across the ranked chain at runtime, trying a different provider
   first and latching failures so a dead candidate is not retried blindly.
6. Proxy and translate requests when the selected anchor needs it
   (`@zenmux/rosetta-ai` is lazy and pinned; that path needs Node >= 22).
7. Cache the config for the refresh window, and support `suggest-only`,
   `announce` and verbose diagnostics.

**Not in scope:** OpenCode v1 (the `server()` entry was removed); drawing any
UI; owning the OpenChamber settings panel; persisting a session anchor as an
override; voice input, speech recognition or microphone capabilities. Model-type
metadata and virtual-anchor selection for specialized non-chat model types
(speech, tts, transcription, image, video, music, embedding, decision, router,
tool-call) via the `modelselect/auto-*` anchors are in scope.

## OpenChamber Extension

`openchamber-modelselect/` with `service/`, `panel/` and `background/` sources
and their committed bundles.

1. Show the host-rendered Work Status section for the open session: task,
   tier, models chain, Think effort, Jev reason and Go quota.
2. Be the single owner of file I/O through the local service: plugin options,
   extension config, models chain, the host-detection session map and quota
   answers all pass through it.
3. Provide the settings panel for the plugin options and the extension config.
4. Provide the session action that shows the pick of the session it ran on.
5. Answer OpenChamber's Usage page as a quota provider.
6. Answer the agent's permission requests and forms through the granted
   session events and answers.
7. Keep the panel presentation-only: no `files` capability, no filesystem
   paths; it talks to the service through `panel/src/api.js`.

**Not in scope:** routing or dispatch (the plugin owns it, per
`docs/routing-flow.md`); choosing the session anchor (done in the OpenCode model
picker); editing bundles by hand; an always-on polling process; voice input,
speech recognition or microphone capabilities. Model-type metadata and
virtual-anchor selection for specialized non-chat model types via the
`modelselect/auto-*` anchors are in scope.

## Shared core, config and maintenance

`core/`, `scripts/`, `config/`, `data/`, `tests/`.

1. Keep one implementation of routing decisions (routing, chain, failover,
   budget, catalog, registry, lookup, probe, exclusions, model refs) in
   `core/`.
2. Vendor it into `github-action/src/shared/core/` and
   `plugin/src/shared/core/` with `scripts/build-core.js`; never edit the
   copies, and rebuild the extension bundles when they inline it.
3. Define task types in `config/task-types.yaml`, with fallback scores,
   capabilities and providers in the sibling config files.
4. In the maintenance run, fetch the Zen/Go catalogs and LiveBench, read
   prices from the model-list APIs, score per task type, and write the two
   published artifacts (`data/model-config.json` task contract with the
   v2 view derived from `ranked`, `data/model-registry-v2.json` sole
   inventory) plus maintenance-internal snapshots/reports and the README
   tables. `config/` stays hand-authored input only; `data/` stays
   generated only.
5. Commit the recomputed config so every consumer picks it up at its next run.
6. Cover maintenance, benchmark and catalog logic with the Python tests, and
   the action and plugin with their Node tests.

**Not in scope:** hand-editing `data/model-config.json`; changing a model by
editing workflow files; letting a docs pricing cell override the API's current
price.

## Sim harness

`sim/` (`engine/`, `adapters/`, `scenarios/<component>/`, `fixtures/`, `fuzz/`,
`report/`), run with `npm run sim`.

1. Boot action, action-v2, plugin, service, panel and pipeline components
   against sandboxed scenarios.
2. Ship a matching scenario for every change to shipped behavior under
   `github-action/`, `github-action-v2/`, `plugin/`,
   `openchamber-modelselect/`, `scripts/` or `core/`.
3. Keep scenarios deterministic: fixed seeds, replayed network, sandboxed
   filesystem.
4. Run the seeded generative fuzz pack over the shared routing and budget
   core.

**Not in scope:** replacing the unit test suites; CI wiring (intentionally not
added yet).

## Docs and workflow automation

`README.md`, `docs/`, `AGENTS.md`, `SCOPE.md`, `CHANGELOG.md`, `openspec/`,
`.github/workflows/`.

1. Keep the README the entry point, `docs/routing-flow.md` the canonical
   ownership and flow schema, and the component READMEs the detail.
2. Keep `AGENTS.md` the directive and this file the scope record; update both
   when a boundary moves.
3. Record changes in `CHANGELOG.md` under `[Unreleased]` until a release tag
   exists.
4. Keep the automation that maintains the project: the maintenance workflow,
   plugin stable and canary releases, the sync cleanup, the Renovate bundle
   rebuild and the lint workflow.
5. Keep OpenSpec artifacts aligned with the specs and the routing flow.

**Not in scope:** adding a workflow without adding it to `.github/sync.yml`;
storing an `OPENCODE_API_KEY` secret (credentials come from the OIDC exchange);
documenting behavior that `docs/routing-flow.md` does not also reflect.
