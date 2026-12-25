![Banner](./docs/banner.svg)

# OpenCode Modelselect

[![GitHub last commit](https://img.shields.io/github/last-commit/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/commits/main)
[![GitHub issues](https://img.shields.io/github/issues-raw/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/issues)
[![GitHub pull requests](https://img.shields.io/github/issues-pr/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/pulls)
[![GitHub license](https://img.shields.io/github/license/dianlight/opencode-modelselect-action)](https://github.com/dianlight/opencode-modelselect-action/blob/main/LICENSE)

### Subproject versions

[![Action](https://img.shields.io/github/package-json/v/dianlight/opencode-modelselect-action?filename=github-action%2Fpackage.json&label=action)](https://github.com/dianlight/opencode-modelselect-action/blob/main/github-action/package.json)
[![Plugin](https://img.shields.io/github/package-json/v/dianlight/opencode-modelselect-action?filename=plugin%2Fpackage.json&label=plugin)](https://github.com/dianlight/opencode-modelselect-action/blob/main/plugin/package.json)
[![Extension](https://img.shields.io/github/package-json/v/dianlight/opencode-modelselect-action?filename=openchamber-modelselect%2Fpackage.json&label=extension)](https://github.com/dianlight/opencode-modelselect-action/blob/main/openchamber-modelselect/package.json)

### Status badges

[![Task types](https://img.shields.io/badge/task%20types-25-blue)](./docs/status.md)
[![Providers](https://img.shields.io/badge/providers-9-blue)](./docs/providers.md)
[![Models](https://img.shields.io/badge/models-187-blue)](./docs/models.md)
[![Provider variants](https://img.shields.io/badge/provider%20variants-243-blue)](./docs/providers.md)
[![Last update](https://img.shields.io/badge/last%20update-2026--12--24-lightgrey)](./docs/status.md)

> Model routing ecosystem for OpenCode — one central config, no sync, no edits.

OpenCode Modelselect picks the best model for each task type (plan, review,
code, debug, …) from a LiveBench-driven ranking, then routes it live inside
OpenCode sessions and in CI. Update the config once; every component picks it up.

## Why it's useful

- **No model lock-in** — ranked candidates with automatic failover at runtime.
- **One source of truth** — `data/model-config.json` drives action, plugin and status view.
- **Cost-aware** — free-first by default, with blended cost and value scoring.

## Requirements

- OpenCode **v2** (plugin is v2-only).
- GitHub Action pinned to a SHA or `@v1` tag.
- Node 20+ for local development; **Node 22+** for `modelselect/auto-rosetta` translation.

## Quick start

### Select Model Action (v1)

```yaml
- name: Select model
  id: resolve
  uses: dianlight/opencode-modelselect-action@v1
  with:
    task-type: review
    tier: go
```

### OpenCode + modelselect Action (v2)

```yaml
- uses: dianlight/opencode-modelselect-action/github-action-v2@main
  with:
    task-type: review
    tier: auto
    prompt: Implement the change described in the issue.
    use_github_token: true
```

### Modelselect Plugin

Install in OpenCode v2, then pick `modelselect/auto-rosetta` — it inherits the
configured free/go preference, translates to the selected upstream protocol
(`chat`, `responses`, `messages`, `google`) and walks the task chain with
failover. Specialized anchors are also available for non-chat models
(`modelselect/auto-small`, `auto-decision`, `auto-router`, `auto-tool-call`,
`auto-embedding`, `auto-image`, `auto-video`, `auto-speech`, `auto-tts`,
`auto-transcription`, `auto-music`). `auto-free-first` and `auto-go-first`
are deprecated; see the [plugin README](./plugin/README.md) and
[routing flow](./docs/routing-flow.md) for migration details.

### OpenChamber Extension

Build and load the extension; the host renders the status section. See
[openchamber-modelselect README](./openchamber-modelselect/README.md).

No default models: if the config is unreachable or the entry is missing, the v1
step fails hard unless an explicit `fallback-model` is given.

## Components

| Component | Path | Deep docs |
|-----------|------|-----------|
| Select Model Action | `github-action/` | [README](./github-action/README.md) |
| OpenCode + modelselect Action (v2) | `github-action-v2/` | [README](./github-action-v2/README.md) |
| Modelselect Plugin | `plugin/` | [README](./plugin/README.md) |
| OpenChamber Extension | `openchamber-modelselect/` | [README](./openchamber-modelselect/README.md) |

- **Select Model Action** preselects the model in CI before running OpenCode
  (`task-type` + `tier` → `model` output).
- **Modelselect Plugin** routes the model live inside sessions, inferring the
  task type from project signals, prompt text and agent tag.
- **OpenChamber Status View** is a host-rendered status section fed by a local
  service (file I/O owner, settings, model chain, session activity).

## Project status

See [docs/status.md](./docs/status.md) for the full snapshot (models, providers,
task types, last update). Summary links:

- [Model recommendations by task type](./docs/models.md) — best Zen/free/Go pick per task.
- [Provider catalog](./docs/providers.md) — every provider, class, counts.
- [Routing flow](./docs/routing-flow.md) — end-to-end routing schema.

## Central config and maintenance

`data/model-config.json` is the actual configuration, keyed by task-type only
(`task-types.<name>.{go,free}`), consumed by every component at startup. Run
`mise run maintenance` to recompute; review the committed diff.

## Provider-model v2

Two published files carry the whole routing contract:

- **Tasks** (`data/model-config.json` `task-types.<name>`) — `go`/`free` picks,
  `think` hint, task meta, rankings.
- **Inventory** (`data/model-registry-v2.json`) — every model once, with
  provider variants and costs.

## Recorder (provisional scores)

Manual `/modelselect recorder` captures real-session behavior into a provisional
score draft. Scores are never auto-applied. See `docs/routing-flow.md`.

## Sponsor

<a href="https://github.com/sponsors/dianlight"><img src="https://img.shields.io/github/sponsors/dianlight?style=flat-square&logo=githubsponsors&logoColor=%23EA4AAA" alt="Github Sponsor"></a>
<a href="https://www.buymeacoffee.com/ypKZ2I0"><img src="https://img.buymeacoffee.com/button-api/?text=Buy me a coffee&emoji=&slug=ypKZ2I0" alt="Buy Me a Coffee"/></a>

### Referral

If you're interested in an OpenCode Go plan, [click this referral link](https://opencode.ai/go?ref=HKKSCM481M) — you'll get a $5 credit.

## License

[MIT License](./LICENSE)

## Model Recommendations by Task Type

> Automatically updated by the `opencode-maintenance` workflow.

The generated tables live in their own files:

- [Model recommendations by task type](./docs/models.md) — the best Zen,
  free and Go pick per task, with LiveBench score and blended cost.
- [Provider catalog](./docs/providers.md) — every provider the routing model
  knows, its class and the models it serves.
