# Opencode Modelselect

[![GitHub release](https://img.shields.io/github/v/release/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/releases)
[![GitHub last commit](https://img.shields.io/github/last-commit/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/commits/main)
[![GitHub issues](https://img.shields.io/github/issues-raw/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/issues)
[![GitHub pull requests](https://img.shields.io/github/issues-pr/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/pulls)
[![GitHub license](https://img.shields.io/github/license/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/blob/main/LICENSE)

Model routing ecosystem for OpenCode: GitHub Action for CI, live plugin
for sessions, OpenChamber status view, and LiveBench-driven model ranking
from one central config (`data/model-config.json`), so model updates
propagate with no sync and no edits.

## Components

| Component | Path | Deep docs |
|-----------|------|-----------|
| Select Model Action | `github-action/` | [github-action/README.md](./github-action/README.md) |
| OpenCode + modelselect Action (v2) | `github-action-v2/` | [github-action-v2/README.md](./github-action-v2/README.md) |
| Modelselect Plugin | `plugin/` | [plugin/README.md](./plugin/README.md) |
| OpenChamber Extension | `openchamber-modelselect/` | [openchamber-modelselect/README.md](./openchamber-modelselect/README.md) |

- **Select Model Action** preselects the model in CI before running the
  OpenCode step (`task-type` + `tier` → `model` output). The root
  `action.yml` is a thin shim pointing at `github-action/src/index.js`, so
  `uses: dianlight/opencode-modelselect-action@v1` keeps working; the
  subpath `.../github-action@v1` resolves the same code directly. See the
  component README for inputs, outputs, `tier: auto` probing, `max-cost`
  budgets and fail-closed behavior.
- **Modelselect Plugin** routes the model live inside OpenCode sessions,
  inferring the task-type from project signals, prompt text and agent tag.
  OpenCode v2 only. See the component README for install (v2/OpenChamber),
  options, host detection, the `modelselect/auto-*` virtual models (including
  the specialized model-type anchors for tts, speech, embedding, music,
  decision, router, tool-call, image, video and transcription), the
  `/modelselect` command, token resolution and trial runs.
- **OpenChamber Status View** is a host-rendered Work Status section
  (`contributes.statusSection.source`, OpenChamber >= 2.6.1): the host draws
  the plugin's newest project pick plus the auto-update-router switch and a
  tier select, fed by a local service. That service is the extension's only
  owner of file I/O: the settings panel (plugin options, extension config,
  models chain) and a "Model select pick" session action both go through it,
  so the package asks for no file permissions. It also records session
  activity into the host-detection session map the plugin reads, and answers
  OpenChamber's Usage page as a quota provider. See the component README for
  install, build and test.

## Quick start

One step with the v2 action (recommended): it configures the plugin and runs
OpenCode, so the model is resolved and fails over at runtime.

```yaml
- uses: dianlight/opencode-modelselect-action/github-action-v2@main
  with:
    task-type: review
    tier: auto
    prompt: Implement the change described in the issue.
    use_github_token: true
```

Or keep the two-step v1 flow (preselect, then run OpenCode with a pinned model):

```yaml
- name: Select model
  id: resolve
  uses: dianlight/opencode-modelselect-action@v1
  with:
    task-type: review
    tier: go

- uses: anomalyco/opencode/github@<sha>
  with:
    model: ${{ steps.resolve.outputs.model }}
```

There are no default models: if the config is unreachable or the entry is
missing, the v1 step fails hard unless an explicit `fallback-model` is given.
The v2 action delegates that decision to the plugin, which also retries with
another candidate if the chosen model is rejected at runtime.

## Central config and maintenance

`data/model-config.json` is the **actual configuration**, keyed by
task-type only (`task-types.<name>.{go,free}`), consumed by every component
at startup. The maintenance script (`scripts/opencode_maintenance.py`, run
by the `opencode-maintenance` workflow) recomputes the config each run and
commits it directly; task types are defined in `config/task-types.yaml`.
To change a model: run `mise run maintenance` and review the committed
`data/model-config.json` diff — downstream workflows pick it up
automatically at their next run.

## Provider-model v2

Two published files carry the whole routing contract:

- **Tasks** (`data/model-config.json` `task-types.<name>`) — `go`/`free`
  picks, the `think` hint, task meta (`label`, `description`,
  `jev_criteria`), and the rankings (`go_ranked`, `free_ranked`,
  provider-agnostic `ranked`). The v2 task view — each task's ordered
  canonical model ids — is derived from `ranked` at runtime.
- **Inventory** (`data/model-registry-v2.json`) — every model once, with
  its free/non-free provider **variants** and their costs. This is the
  sole inventory file; v1 chain consumers flatten the variants into
  provider rows at runtime.

At selection time the runtime (action, plugin, OpenChamber models preview)
prefers the v2 resolution: it resolves task → canonical model ids →
variants, ordering the variants by the `free-first` / `go-first`
preference, then cost, and on equal cost+score it picks the engine
provider (`opencode` / `opencode-go`) over an external one. When v2 has no
usable variant (provider unreachable, latched, over budget), the reader
falls back to the v1 task entries. Both artifacts are written by the same
maintenance run.



## Recorder (provisional scores)

The plugin ships a manual `/modelselect recorder` command (`start|pick|list|status|done`)
that captures how a single model behaves in a real session and writes a
provisional score draft to `<cacheDir>/recorder-proposal-<session>.yaml`. The
scores are tagged with confidence/sample size and are **never auto-applied** to
`config/model-scores.yaml`; verify with secondary sources before adopting.
See `docs/routing-flow.md` for details.

Use `recorder done --issue` to transport a finished proposal as a GitHub issue:
it creates (or updates) an issue titled `recorder-proposal: <model>` with a
body marker `<!-- modelselect-recorder-proposal:v1 -->`, label
`recorder-proposal`, and the proposal's sha256. Approve with the owner-only
comment `/approve recorder <sha256>`; the workflow then opens or updates the PR
`recorder-proposal-<n>` with PROVISIONAL scores. `gh` auth comes from your
local login; no token is stored in the plugin.

## Model Recommendations by Task Type

> Automatically updated by the `opencode-maintenance` workflow.

The generated tables live in their own files:

- [Model recommendations by task type](./docs/models.md) — the best Zen,
  free and Go pick per task, with LiveBench score and blended cost.
- [Provider catalog](./docs/providers.md) — every provider the routing model
  knows, its class and the models it serves.

## Sponsor

<a href="https://github.com/sponsors/dianlight"><img src="https://img.shields.io/github/sponsors/dianlight?style=flat-square&logo=githubsponsors&logoColor=%23EA4AAA" alt="Github Sponsor"></a>
<a href="https://www.buymeacoffee.com/ypKZ2I0"><img src="https://img.buymeacoffee.com/button-api/?text=Buy me a coffee&emoji=&slug=ypKZ2I0" alt="Buy Me a Coffee"/></a>

### Referral

If you're interested in subscribing to an OpenCode Go plan, [click this referral link](https://opencode.ai/go?ref=HKKSCM481M) — you'll get a $5 credit, and $5 will be donated to support this project.

## License

[MIT License](./LICENSE)