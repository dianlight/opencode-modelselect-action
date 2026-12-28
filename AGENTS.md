# AGENTS.md

## Repository purpose

This repo is a model-routing hub for OpenCode: a GitHub Action (canonical code in `github-action/`, thin `action.yml` shim at the root), an OpenCode plugin (`plugin/`), and an OpenChamber status view (`openchamber-modelselect/`). The action preselects the OpenCode model for a task class and tier, plus the workflow distribution hub that consumes it downstream.

## Scope

[`SCOPE.md`](./SCOPE.md) records what the project and each subproject is for, as an ordered list, and what is deliberately out of scope. Read it with this file: AGENTS.md is the directive (rules, conventions, commands), SCOPE.md is the boundary record. When they disagree, AGENTS.md wins and SCOPE.md is corrected.

## Active vs deprecated workflows

- **Active:** no pipeline workflows remain. The repo ships the select-model action plus `opencode-maintenance.yaml` and `sync-actions.yml`. Nothing is synced downstream anymore (`.github/sync.yml` carries an empty file list).
- **Deprecated (removed):** `opencode.yml`, `opencode-triage*.yaml`, `opencode-implement.yaml`, `opencode-review.yaml` were deleted earlier; `opencode-pr-review.yml`, `opencode-pr-comment.yml`, `opencode-issue-handler.yml` (the 6-process automation pipeline) plus the shared `.github/scripts/auth.sh` (`/oc` command parser), `RUNBOOK.md`, and `.github/workflows/WORKFLOWS.md` are now deleted as well. `sync-actions.yml` opens cleanup PRs removing them from downstream repos.
- Do not add new workflow files without also adding them to `.github/sync.yml`.

## Commands

```bash
# Python env (uses mise)
mise install                  # installs python 3.14 + ruff + yamllint, pip installs requirements.txt

# Lint YAML (also runs in CI via opencode-maintenance)
mise run lint-yaml

# Lint Python with ruff (also runs in CI via opencode-maintenance)
mise run lint-python

# Run the maintenance script (fetches models, updates README)
mise run maintenance
# or directly:
python scripts/opencode_maintenance.py
```

## Architecture

### 6-process pipeline (removed)

The `/oc` / `/ocf` slash-command pipeline (Processes 1–6 across
`opencode-pr-review.yml`, `opencode-pr-comment.yml`,
`opencode-issue-handler.yml`) has been deleted, along with its command parser
(`.github/scripts/auth.sh`), `RUNBOOK.md`, and `.github/workflows/WORKFLOWS.md`.
`/oc` selected the Go (paid) model tier; `/ocf` selected the free tier. The
authorization gate (`author_association` in `OWNER/MEMBER/COLLABORATOR`) applied
to those workflows while they existed. The `go`/`free` tier inputs on the
select-model action remain — only the slash-command trigger syntax is gone.

The select-model action (canonical `github-action/action.yml` + `github-action/src/index.js`, root `action.yml` shim pointing at it, Node 24, zero dependencies) preselects the model for a `task-type` + `tier` (`go`/`free`) step before the OpenCode step, from the central model config (`data/model-config.json`). There are **no default models**: if the config is unreachable or the entry is missing, the step fails hard and the workflow stops (unless an explicit `fallback-model` input is given). Model selection needs no sync since downstream workflows call this repo's action directly.

### Central model config

`data/model-config.json` is the **actual configuration**, keyed by task-type only (`task-types.<name>.{go,free,think}`, where `think` is the default|minimal|low|medium|high|xhigh reasoning-effort hint fed from `config/task-types.yaml`), consumed by every OpenCode step at startup via the select-model action (`model: ${{ steps.resolve.outputs.model }}`).
There is no separate v2 task file: the v2 task view (the full ordered ranking of scored/routable canonical model ids per task — no top-N cutoff) is derived from each entry's `ranked` list at runtime (`core/registry.js` `taskTableV2`), and `data/model-registry-v2.json` is the sole published inventory (one entry per model with its free/paid provider variants; `core/catalog.js` flattens variants into catalog rows for the v1 chain). Each entry also carries the task meta (`label`, `description`, `jev_criteria`, optional `agent`) copied from `config/task-types.yaml`, and slim `{model, score}` tier rankings — costs/capabilities live once in the registry, never repeated in the config. Readers aggregate variants from every model in the derived list before filtering, so a filtered-out primary no longer forces a fallback. The maintenance run writes both published files; readers prefer v2 resolution and fall back to v1. `config/` is hand-authored input only and `data/` is generated only — the flow is one-way.

The config also carries `protocol` (per model: `chat`, `responses`, `messages`, `google`, `systemone` or `decisions`), the wire contract separate from the `endpoints` route label. `custom` is the Console partner route, never a protocol: Rosetta eligibility consults `protocolFor(...) ?? endpointFor(...)`, and the routing chain excludes variants whose protocol cannot be served by the dispatch path.

The maintenance script recomputes the config each run and the workflow commits `data/model-config.json` directly, so the new models immediately become the selection target. When the audit detects coverage issues (stale fallback entries, missing scores, vision mismatches), the workflow acts directly in the same run — no checkbox round-trip: it opens a fresh maintenance issue (assigned to the repo owner) and immediately runs OpenCode to research the missing scores and open the "Fix model coverage issues" PR (assigned to the repo owner, always superseding any open automation PR). Each audit run closes any open maintenance issue and opens a fresh one. The report issue carries no checkboxes and there are no `issues`/`issue_comment` triggers anymore.

To change a model: never edit workflow files. Run `mise run maintenance`, review the committed `data/model-config.json` diff — downstream workflows pick it up automatically at their next run.

`modelselect/auto-*` ids are routing anchors, not answerers. Session turns route through the plugin's hooks; stateless Small Model / title / generate calls do not have a session, so the local proxy resolves a `small-model` pick itself. `modelselect/auto-small` is the sole exception: autoset persists it as `smallModelOverride` (with `smallModelUseDefault: false`) and the proxy walks the whole `small-model` chain inside the request, latching failed candidates and retrying the next one — the Small Model must succeed whenever any model in that chain can respond. Never persist the session anchors (`auto-free-first` / `auto-go-first` / `auto-rosetta`) as overrides, and never persist a virtual id as `walkthroughModelOverride`; those still walk the ranked chain to the first concrete model.

### Sync system

`.github/sync.yml` defines 4 downstream repos and an empty file list (nothing is synced). The `sync-actions.yml` workflow only opens the cleanup PRs removing deprecated workflows. Requires a `GH_PAT` secret.

### Maintenance

`scripts/opencode_maintenance.py` fetches model catalogs (OpenCode Zen/Go + LiveBench), scores models per task type, updates `README.md` tables, saves results to `data/*.json`, and rewrites `data/model-config.json` directly (committed by the workflow). Each run also reads prices from the model-list JSON APIs' native `cost.text.{input,output}.price` (`https://opencode.ai/zen/v1/models` and `https://opencode.ai/zen/go/v1/models`) and stores them per model in `data/zen_models.json` and `data/go_models.json` (`pricing` field + `pricing_source`). The Go API also carries `go.monthly_usage` per plan, which becomes the per-model `monthly_usage` in the registry — for Go this dollar allowance, not the token price, is the fixed-subscription limit; the token price is the rate at which it is consumed. The docs pricing pages (`https://opencode.ai/docs/it/zen#pricing`, `https://opencode.ai/docs/go`) are read only for the endpoint table and as a price gap-filler — a docs cell like "$4.00 $2.00" shows old and discounted prices together and must not override the API's current rate. The usable free list (`free`) is the union of `-free`-suffixed models and any model published as "Free" by native cost or the docs page — some free models (e.g. `big-pickle`) do not carry the `-free` suffix. The candidate universe is the union of the public Zen/Go catalogs and every active Console model (Zen, Go and partners): partner rows are provider-scoped refs (`<provider>/<model>`) on the custom inference route (`/inference/custom/<conn_id>`), and the paid tier includes paid partners. Runs on a schedule and on pushes to `opencode-maintenance.yaml`.

## Config files

- `.mise.toml` — tool versions (Python 3.14, yamllint 1.38) and task shortcuts
- `.yamllint` — 180-char line limit for GitHub Actions expressions, 2-space indent, truthy rule relaxed
- `config/task-types.yaml` — task type definitions with priority subscores
- `config/model-scores.yaml` — static fallback scores for models not on LiveBench
- `config/model-capabilities.yaml` — curated per-model context/modalities (wins over the models.dev lookup; rows carry `context` + `modalities`, null when unknown)
- `ruff.toml` — ruff linter configuration (Python)

## Workflow conventions

- All OpenCode steps pin the action: `anomalyco/opencode/github@<sha>`
- All OpenCode steps preselect their model via the select-model action (`uses: dianlight/opencode-modelselect-action@v1`, same ref here and downstream since workflows sync verbatim) with `task-type` + `tier` inputs; the `with: model:` input is always `${{ steps.resolve.outputs.model }}`
- OpenCode credentials come from GitHub OIDC service auth, not a stored key: the workflow's `id-token: write` token is exchanged at `https://opencode.ai/console/auth/oauth/token` (audience `https://opencode.ai/console`, `client_id` = the `OPENCODE_CLIENT_ID` secret) and exported as `OPENCODE_API_KEY` through `$GITHUB_ENV`. There is no `OPENCODE_API_KEY` secret; refresh the exchanged token right before any long-running OpenCode step, since its lifetime is undocumented.
- Every OpenCode step uses `continue-on-error: true` followed by reaction-on-success/failure steps
- Issue titles are passed via `env:` (not inline substitution) to prevent shell injection
- Multi-line strings in `run: |` blocks must be consistently indented — all content lines must share the same indentation as the first content line; use temp-file patterns (`echo ... > /tmp/file`) instead of inline `--body "..."` for long comment bodies
- Do not add new workflow files without also adding them to `.github/sync.yml` (see above) — even though the file list is currently empty, the repo list there still drives the cleanup PR job
- `recorder-proposals.yml` is repo-local: recorder proposal issues are approved by an owner-only `/approve recorder <sha256>` comment whose hash must match the current issue body (editing invalidates); the workflow opens/updates PR `recorder-proposal-<n>` with PROVISIONAL scores and never pushes to main.

## Documentation sync

- `docs/routing-flow.md` is the canonical flow schema for plugin/extension routing.
- Update it in the same change when behavior in `plugin/src/v2.js`, `plugin/src/proxy.js`,
  `openchamber-modelselect/service/`, or the plugin/extension ownership boundary changes.
- Any add, remove, rename, deprecation or behavior change of an `auto-*` virtual anchor
  (task type, model-type gate, chain/sticky behavior, dispatch path or persistence scope)
  must update the anchor tables in `docs/routing-flow.md` in the same change, and the
  user-facing virtual-provider section of `plugin/README.md` when its wording changes.
- Hook-provided answers: `session.http.request` may carry `event.response`. Only on
  OpenCode `>=2.4.4` (bundled or external server; unknown version disables the branch)
  a set response is returned unchanged as the model answer with no upstream transport;
  it is recorded in status (`source` gains `+intercept`, deduped per turn) but never
  persisted as a pick, override, or anchor, and no bodies/credentials are logged.
  A missing response runs normal proxy routing and failover. See `docs/routing-flow.md`.
- Proxy body floors: gzip request handling is header-driven with no OpenCode-version
  gate (`>=2.4.3` is the host release that starts sending gzip; undecodable/unsupported
  encodings are terminal 400s `modelselect_request_decode`/`modelselect_request_encoding`,
  never forwarded). Prompt-cache prefix capture/restore (leading `developer` item in a
  Responses `input`) applies only on OpenCode `>=2.3.2` (unknown version disables it,
  like the hook-response floor above). See `docs/routing-flow.md`.
- Keep `AGENTS.md`, `README.md`, plugin/extension README files, and OpenSpec rules aligned
  with that document.

## Changelog

When updating `CHANGELOG.md`:

- Always fetch remote tags first (`git fetch --tags --force` or `git ls-remote --tags origin`) to detect release tags.
- Changes made after the latest release tag go under `## [Unreleased]`.
- Changes that belong to an already-released version go in the appropriate release paragraph (e.g. `## [0.1.0]`), never in `[Unreleased]`.
- If no release tags exist, all entries go under `## [Unreleased]`.

## Validation

- **Always run `mise run lint-yaml` after editing any YAML file** — the CI lints YAML and a `syntax error: could not find expected ':'` usually means a `|` block line broke out of the correct indent level
- **Always run `mise run lint-python` after editing any Python file** — the CI checks Python with ruff
- After changing anything under `core/`, run `mise run build-core` and commit the regenerated `github-action/src/shared/core/` and `plugin/src/shared/core/` copies — CI and `plugin/test/core-vendor.test.js` fail on drift (`mise run build-core-check`). The extension bundles also inline parts of this shared core, so rebuild and commit them too (`bun install && bun run build` in `openchamber-modelselect/`), or CI's bundle-staleness check fails.
- Verify with `node --check github-action/src/index.js` after changing the action (run from `github-action/` as `node --check src/index.js`); `npm test` at the root delegates to `github-action/test/`
- After changing `openchamber-modelselect/service/src/*.js`,
  `openchamber-modelselect/panel/src/*.js` or
  `openchamber-modelselect/background/src/*.js`, rebuild the bundles
  (`bun install && bun run build` in `openchamber-modelselect/`), verify with
  `bun run check` (also runs `openchamber-guest-check`), run `bun run test`
  (view schema, chain, live service, manifest, panel frame), and commit the
  rebuilt `service/main.js` / `panel/main.js` / `background/main.js` alongside
  the source. CI fails on a stale committed bundle. The status section is
  host-rendered (`contributes.statusSection.source`, OpenChamber >= 2.6.1):
  there is no status iframe/bundle, and every view row must pass
  `guestStatusViewSchema` or the host blanks the whole section. The local
  service is the extension's only owner of file I/O — the package must keep
  `contributes.capabilities` and `contributes.filesystem` absent; the panel
  talks to the service through `panel/src/api.js` only.

## Docker test environment

A reproducible container for running OpenCode with the local plugin checkout lives
in `docker/test-env/` (see `docker-compose.test.yml`). Use it to test and live-test
changes instead of relying on the host toolchain:

- Build: `docker build -f docker/test-env/Dockerfile -t modelselect-test-env .`
- Plugin tests: `docker run --rm modelselect-test-env test`
- Sim scenarios: `docker run --rm modelselect-test-env sim`
- Interactive shell: `docker run --rm -it -e OPENCODE_API_KEY=... -v "$PWD:/workspace" modelselect-test-env`
- Headless server: `docker run --rm -p 4096:4096 -e OPENCODE_API_KEY=... modelselect-test-env serve`

After any change under `plugin/`, `core/`, `sim/`, or `scripts/`, rebuild the
image and run `test` + `sim` in the container before committing; the container
is the canonical verification surface for runtime behavior.

When an OrbStack MCP server is available, prefer it over shelling out to the
`docker` CLI for building, running, inspecting, and managing containers and
images (image builds, container lifecycle, logs, exec). Fall back to the CLI
only when the MCP is unavailable or lacks the needed operation.

## Product scope

Voice is not a thread to follow for this project. Do not propose or implement
voice input, speech recognition or microphone capabilities for the modelselect
plugin or extension; model selection stays on the panel, command palette and
session action surfaces.

Exception: model-type metadata and virtual-anchor selection for specialized
non-chat model types (speech, tts, transcription, image, video, music,
embedding, decision, router, tool-call) are in scope and are delivered through
the `modelselect/auto-*` anchors (`auto-tts`, `auto-speech`, `auto-embedding`,
`auto-music`, `auto-decision`, `auto-router`, `auto-tool-call`, `auto-image`,
`auto-video`, `auto-transcription`). These anchors route via the model-type
compatibility gate and proxy pass-through/native-SDK dispatch; they do not
introduce voice input, speech recognition or microphone capabilities.

## Sim harness

The component simulator (`sim/`, `npm run sim` → `node sim/run.js --all`) boots action, plugin, service, panel and pipeline components against sandboxed scenarios (fixtures under `sim/fixtures/`, net replay, subprocess/vm boundaries), plus a seeded generative fuzz pack over the shared routing/budget core.

- **Maintain the sim with shipped code.** Any change to behavior under `github-action/`, `plugin/`, `openchamber-modelselect/`, `scripts/`, or `core/` must ship with a matching sim scenario (new or updated) under the right `sim/scenarios/<component>/` and any new fixtures under `sim/fixtures/`.
- Run `npm run sim` before committing; the full suite must pass. Keep scenarios deterministic (fixed seeds, replayed network, sandboxed FS).
- Scenario discovery is automatic (`sim/scenarios/<component>/*.cjs`) — no registry list to update when adding a scenario.
- CI wiring for the sim is intentionally not added yet.

## Renovate

`.github/renovate.json` auto-updates GitHub Actions every Monday with automerge enabled.

The extension bundles are committed build artifacts that inline `@openchamber/sdk`, so
an SDK bump leaves them stale and CI's staleness check fails the PR. The Mend-hosted
Renovate app cannot run a rebuild (it blocks `postUpgradeTasks`), so
`.github/workflows/renovate-bundle.yml` rebuilds the bundles on Renovate's pull
requests and commits the result to the PR branch. Renovate stops updating a branch
whose commits it did not create, so those PRs need a human merge.

The rebuild workflow pushes with `GITHUB_TOKEN`, and GitHub does not trigger
workflows for such a push: it creates the runs for the new commit but holds them
back as `action_required`. The workflow therefore sweeps the run list for the new
commit and approves those runs, which lets CI and the rebuild run on the new commit
by themselves. The records appear a few seconds after the push, so the sweep waits
instead of giving up at the first empty result.
