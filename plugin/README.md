# @dianlight/opencode-modelselect-plugin

Auto-select the OpenCode model from project signals, prompt text and agent tag.
OpenCode v2 only: the package root `/index.js` loads the v2 `{ id, setup }`
definition (`src/v2.js`); the v1 `server()` entry was removed.

Node >= 20, requires OpenCode v2. Runtime dependencies (pinned, loaded lazily):
`@zenmux/rosetta-ai` (primary Rosetta translator) and `llm-bridge` (fallback
when Rosetta translation fails) — only `modelselect/auto-rosetta` needs them,
and that translation path requires Node >= 22. Everything else in the plugin
stays dependency-free.

## Install

Published to **GitHub Packages** by the `release-plugin` workflow on
`plugin-v*` tags (GitHub Packages only hosts scoped names), or point at a
local checkout. Route the `@dianlight` scope at the registry in your npm
config — plus a token with `read:packages` on
`//npm.pkg.github.com/:_authToken=…` for private access:

```ini
# ~/.npmrc or <project>/.npmrc
@dianlight:registry=https://npm.pkg.github.com
```

```sh
npm install @dianlight/opencode-modelselect-plugin
```

```jsonc
// opencode.json / opencode.jsonc — OpenCode v2 (key is plural "plugins")
{
  "plugins": [
    // from GitHub Packages:
    "@dianlight/opencode-modelselect-plugin",
    // ...with options:
    // { "package": "@dianlight/opencode-modelselect-plugin", "options": { "tier": "auto" } },
    // ...or from a local checkout (v2 also loads .opencode/plugins/):
    // { "package": "./plugin", "options": { "tier": "auto" } }
  ]
}
```

Canaries — published daily by the `release-plugin-canary` workflow when the
`plugin/` tree changed — install with the `canary` dist-tag:

```sh
npm install @dianlight/opencode-modelselect-plugin@canary
```

or pin a specific canary version:

```sh
npm install @dianlight/opencode-modelselect-plugin@1.2.0-canary.20261202.1
```

### OpenChamber

The plugin belongs in your global OpenCode config
(`~/.config/opencode/opencode.json` / `opencode.jsonc`), in the object form
shown above. OpenCode merges that file with every config layer it reads, so
the same entry loads in OpenChamber's managed server and in standalone
`opencode` TUI — one place to configure both. OpenChamber's own managed
config (now per-instance under `<dataDir>/run/instances/<pid>/`) is merged
above the global one; the legacy `~/.config/openchamber/opencode.managed.json`
is no longer used by this project. `opencode service restart` does not touch
OpenChamber's server. Plugin `console.log` output does not land in
`opencode.log`, so verify via
the chat-visible announce line (`announce: "always"` for testing). The same
applies to `OPENCODE_API_KEY`: OpenChamber's server does not inherit your shell
env, so the plugin reads the key from OpenCode's `auth.json` instead — see
[Token resolution](#token-resolution). The startup log names the source
(`token-source=auth.json:opencode`), never the key.

## Releases

Stable releases are published to **GitHub Packages** by the `release-plugin`
workflow on `plugin-v*` tags (the tag version must match `plugin/package.json`).

Canary releases are published daily by the `release-plugin-canary` workflow
when the `plugin/` tree changed since the last canary publish: the version
becomes a prerelease of the stable version (`<stable>-canary.<yyyymmdd>.<seq>`,
e.g. `1.2.0-canary.20261202.1`) and is published with the `canary` dist-tag.

## Options

```jsonc
{
  "taskType": "auto",       // auto = heuristics, or a fixed task-type (absolute override)
  "defaultTaskType": "generic", // fallback when heuristics score nothing
  "agentTaskMap": {},       // per-agent pins, e.g. { "reviewer": "review" }
  "tier": "auto",           // go | free | auto
  "autoPreference": "free-first", // or go-first (tier auto only)
  "token": "",              // tier auto + decision refinement; falls back to OPENCODE_API_KEY, then auth.json
  "configUrl": "https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-config.json",
  "configRefreshMinutes": 1440, // 0 = refetch every request, default 24h (also governs the task-types cache below)
  "taskTypesUrl": "https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-config.json",
  "fallbackModel": "",      // escape hatch when nothing resolves
  "maxCost": "",            // blended $/1M budget cap; over-budget picks swap to the best ranked fit ("" = off)
  "verbose": false,
  "suggestOnly": false,      // trial mode: log the pick, never switch models
  "decisionRefine": true,    // refine task type using a decision model from the pool
  "decisionModel": "",       // pin a specific decision model (empty = pool)
  "decisionThreshold": 0.6,  // min confidence to accept a refinement
  "decisionTimeoutMs": 10000,// refinement request timeout
  "decisionEndpoint": "https://opencode.ai/zen/v1/systemone",
  "continuation": true,       // zero-signal turns inherit the previous task
  "historyChars": 2000,       // max chars of previous prompt kept for continuation
  "openchamber": "auto"       // host detection: auto (detect) | on | off
}
```

| Option | Default | Description |
|--------|---------|-------------|
| `taskType` | `auto` | `auto` infers from prompt/files/repo/agent; any task-type key pins it globally and skips inference (absolute override, kept for backward compat). |
| `defaultTaskType` | `generic` | Fallback used when the heuristics score nothing (would otherwise be `generic`). Must be a task-type key. |
| `agentTaskMap` | `{}` | Per-agent pins, e.g. `{ "reviewer": "review", "writer": "docs" }` (keys case-insensitive, values must be task-type keys; a JSON string is also accepted). A pinned agent always resolves to its type, beating prompt signals and the `small-model` fast-path. |
| `tier` | `auto` | `go`, `free`, or `auto` (token ? probe live quota : `free`). |
| `autoPreference` | `free-first` | Probe order for `tier: auto`. |
| `token` | `""` | Token for `tier: auto` probing and the Jev call; falls back to `OPENCODE_API_KEY`, then to the `opencode` / `opencode-go` key in OpenCode's `auth.json` (GUI hosts never inherit the shell env). Never logged. See [Token resolution](#token-resolution). |
| `configUrl` | (see above) | Remote central model config, cached locally. |
| `configRefreshMinutes` | `1440` | Cache validity in minutes for both the model config and the task-type list; `0` refetches every request. Stale cache survives fetch failures. |
| `taskTypesUrl` | (see above) | Remote task-type definitions: the task meta inside each `data/model-config.json` entry (published from `config/task-types.yaml` by the maintenance run; derived from the model-config cache when present), cached locally as `task-types-cache.json`. Only fetched when decision refinement is enabled (`decisionRefine`): it supplies the `choice` criteria and the accepted answer list. Accepts `task-types-url` as alias. |
| `fallbackModel` | `""` | Used when no model resolves; empty keeps the current session model with a logged error. |
| `rateLimitRetryBudgetMs` | `600000` | Total sleep budget (ms) for the bounded wait-and-retry after chain exhaustion: waits for fresh rate-limit latches to end in expiry order, then retries only the concrete trigger ref from each latch; a ref whose wait does not fit the remaining budget is not retried early. `0` disables. Accepts `rate-limit-retry-budget-ms` alias. |
| `waitMaxMs` | `43200000` | Cap (ms) for `/modelselect wait` and the Work Status arm button (default 12h). The cap is the give-up deadline only — the wait wakes at the earliest latch expiry. A duration given on the command is clamped to this value. Accepts `wait-max-ms` alias. |
| `maxCost` | `""` | Blended $/1M budget cap (same semantics as the action's `max-cost`, needs `<tier>_ranked` in the config): an over-budget pick is replaced by the best-scoring ranked model within budget; when nothing fits, `fallbackModel` is used or the turn keeps the current model (logged error). Empty disables. Accepts `max-cost` alias. |
| `verbose` | `false` | Log each selection (`task/tier/model`). |
| `suggestOnly` | `false` | Trial mode: resolve task-type/tier/model as usual but never switch models — the pick is only logged to the console as `[modelselect] (suggest-only) task=… tier=… would-select=… current=…`, even with `verbose: false`. Accepts `suggest-only` / `suggest_only` as aliases. |
| `announce` | `switch` | Chat-visible pick line (`[modelselect: task=… tier=… → provider/model $…/1M #pos/len decision=…]`; `→` becomes `would use` in `suggestOnly`): `switch` emits only on model change, `always` every user turn, `off` keeps console logs only. `$…/1M` is the blended price when known, `#pos/len` the chain position when known. `auto-rosetta` always announces every turn (sticky upstream) unless `off`. The trailing `decision=` segment tells why the task is what it is: `off` (refinement disabled), `pinned` (fixed `taskType`), `<choice>@<conf>` (decision model decided, e.g. `review@0.95`), or `kept:<reason>` (`no-token`, `error`, `lowconf`, `unknown`, `empty` — heuristic kept). Delivered as a synthetic chat message (no model turn, no prompt tokens); the prompt line is only the fallback when the host rejects synthetic messages. |
| `decisionRefine` | `true` | Refine the heuristic task-type with a decision model from the pool (default on; fails open when no decision model resolves). |
| `decisionModel` | `""` | Pin a specific decision model (empty = resolve from the pool). |
| `decisionThreshold` | `0.6` | Minimum confidence to accept a refinement. |
| `decisionTimeoutMs` | `10000` | Refinement request timeout in ms. |
| `decisionEndpoint` | `https://opencode.ai/zen/v1/systemone` | SystemOne endpoint for the refinement call. |
| `decisionHint` | `false` | Experimental capability-gated routing hint (default off; requires OpenCode >= 2.4.6 or `capabilityDecisionClassify`). |
| `decisionHintTimeoutMs` | `800` | Timeout for the decision hint in ms. |
| `continuation` | `true` | Zero-signal turns (acks like `do it` / `sì, procedi`, answers after a question, any language or length) inherit the previous substantive turn's task instead of falling to `generic`. The ack match (IT+EN) is only a second opinion — the score decides. Set `false` to disable. |
| `historyChars` | `2000` | Max chars of the previous substantive prompt kept per session for continuation (also fed to Jev as `Previous: … / Current: …` context, plus the last assistant snippet). Accepts `history-chars` alias. |
| `openchamber` | `auto` | Host detection force for the `/modelselect` host line: `auto` detects via `MODELSELECT_OPENCHAMBER` env (`1|true|on|yes` / `0|false|off|no`), then the OpenChamber session map (below); `on` / `off` force a host. Accepts the `open-chamber` alias. See [Host detection](#host-detection-opencode-vs-standalone). |

## How it routes (verified against SDK types)

- `Model.Ref` is `{ providerID, id }`. The `context` hook mutates those
  fields in place for the in-flight turn and calls
  `ctx.session.switchModel` to persist the choice like the model picker
  does. `title`/`compaction`/`generate` requests are deliberately left
  alone so cheap auxiliary calls stay cheap.

Scores each task-type from prompt (50) + touched files (25) + repo
structure (15) + agent tag (10); highest wins, ties go to `generic`
(or `defaultTaskType` when set). `small-model` triggers (commit messages,
titles, summaries) win outright via fast-path. A zero-signal turn (short
ack, answer after a question — any language or length) inherits the
previous substantive turn's task instead of falling to `generic`
(`continuation`, on by default). Resolution order is:
fixed `taskType` (absolute, global) first, then the `agentTaskMap` pin
for the current agent tag, then fast-path, then weighted heuristics,
then continuation, then `defaultTaskType`. Prefer `agentTaskMap` +
`defaultTaskType` over a fixed `taskType` when you want per-agent
control with a safe fallback.

Tier `auto` probes the Go usage endpoint when a token is available
(see [Token resolution](#token-resolution)) and degrades to the preferred tier
instead of failing the session; without a token it uses `free`.

## Usage-aware tier veto

Beyond the boolean probe, `tier: auto` reads the usage snapshot
(`.opencode/.modelselect-cache/usage-limits.json`, refreshed Node-side
from `GET /api/experimental/usage/limits` with a Zen fallback — see
below) and vetoes `go` when it shows spent quota:

- hard veto: any rolling/weekly/monthly window `limited` or ≥ 100%, or a
  spent live budget (`budgets[]` limited/≥ 100%) — even when the cached
  live probe still says ok;
- soft veto with hysteresis: worst window ≥ 95% vetoes `go`, holding
  until back below 90% (no flapping at the boundary);
- the free-quota latch stays supreme for the free side (only a real
  failed request sets it; snapshot data never touches it). Both sides
  spent keeps `go` and lets the fail-soft retry handle the real failure
  instead of flip-flopping;
- pinned tiers (`go`/`free`) are never overridden — the snapshot is only
  recorded in the status file (`goPercent`, `goLimited`,
  `budgetLimited`) and, when known, in the announce line
  (`[modelselect: … (go 92%, resets in 3h)]`);
- everything is fail-open: a missing/corrupt/stale snapshot (older than
  10 min) reads as "no signal" and the turn resolves exactly as before.

The probe itself is `resetsAt`-aware (a far-future reset holds a
negative answer up to 30 minutes instead of re-probing every 5) and
skips its fetch while a fresh (< 90s) snapshot already answers; every
live Zen answer refreshes the display snapshot (Zen carries no budgets,
so prior budgets are preserved).

## Token resolution

A key is needed only for `tier: auto` (live Go-quota probe) and for Jev
refinement. One token serves both, resolved in this order:

1. the `token` option (`opencode-token` alias) — explicit always wins;
2. `OPENCODE_API_KEY` from the environment;
3. the `opencode` (Zen) key in OpenCode's auth store, then `opencode-go` —
   `OPENCODE_AUTH_JSON` when set, otherwise
   `<XDG_DATA_HOME|~/.local/share>/opencode/auth.json`, the same file
   `/connect` writes.

Step 3 exists because a GUI host does not hand your shell environment to the
OpenCode server it spawns. Under OpenChamber `OPENCODE_API_KEY` is empty, so
`tier: auto` degraded to `free` and the announce line showed
`jev=kept:no-token` even with a working key. Now the on-disk key is picked up
automatically — no config change needed. Jev uses the same chain, so
`jevToken` is optional there too.

Nothing usable (no file, bad JSON, an OAuth-only entry, or another provider's
key) simply means no token: `tier: auto` falls back to `free` and, with
`verbose: true`, logs one hint per process naming the option, the env var and
the auth store. The key is never logged, never written to the status file, and
never leaves the machine. The read is memoized, so a `/connect` mid-session is
picked up on the next OpenCode restart (or after `clearAuthCache()` in tests).

To pin a key explicitly instead — e.g. a Go-only key, or a host whose auth
store you do not want read — set it in the plugin options in your global
OpenCode config, alongside the plugin entry:

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "plugins": [
    {
      "package": "@dianlight/opencode-modelselect-plugin",
      "options": { "tier": "auto", "token": "sk-…" }
    }
  ]
}
```

Then reload OpenCode (or reopen OpenChamber) so its server picks the change up.

The remote model config is cached under
`<project>/.opencode/.modelselect-cache/` (`model-config-cache.json`; the
Jev task-type list lives next to it as `task-types-cache.json` and follows
the same `configRefreshMinutes` cadence, but is only fetched when Jev is
enabled); `configRefreshMinutes: 0`
refetches every request, otherwise the cache is reused until it expires.
A failed refetch keeps serving stale cache; only a missing cache with an
unreachable remote throws, and even then the session keeps its current
model (the error is logged, not fatal).

## Status & mode

Each routed turn (including `suggestOnly` runs) writes a
best-effort per-session status file next to the caches — it never throws:

`<project>/.opencode/.modelselect-cache/status-<sessionID>.json`
(`sessionID` sanitized to `[A-Za-z0-9-_]`)

```jsonc
{
  "sessionID": "ses_abc123",
  "taskType": "review",
  "tier": "free",
  "model": "opencode/muse-spark-free", // "provider/id"
  "anchor": "modelselect/auto-rosetta", // virtual auto-* ref routed through this turn | null
  "decision": "pinned",    // off | pinned | <choice>@<conf> | kept:<reason>
  "goOk": null,           // quota probe: true | false | null (no probe ran)
  "think": "high",        // task-type reasoning effort: default | minimal | low | medium | high | xhigh | null
  "variant": null,        // manual picker override (same levels | null); effective effort = variant ?? think
  "freeExhausted": null,  // soft-error latch: true | false | null (quota: 12h; rate limit: 1h)
  "goPercent": null,      // worst Go window % from the usage snapshot (number | null)
  "goLimited": null,      // a Go window is explicitly limited (boolean | null)
  "budgetLimited": null,  // a live budget is spent (boolean | null)
  "source": "cache",      // remote | cache | cache-stale…
  "suggestOnly": false,
  "updatedAt": 1720000000000 // epoch ms
}
```

Usage snapshot for the OpenChamber Models-pane usage-status bar:
`<project>/.opencode/.modelselect-cache/usage-limits.json`
(`{ fetchedAt, source: 'limits'|'zen', go: { rolling, weekly, monthly },
budgets: [...] }`, each Go meter `{ percent, limited, resetsAt }` — the
`UsageLimits.Go` shape). Written best-effort from the `context` hook
(fire-and-forget, throttled to one fetch per 60s, never blocking the
turn): primary source is the local OpenCode HTTP API
(`GET /api/experimental/usage/limits` on 127.0.0.1 — port from
`OPENCODE_PORT` / `OPENCODE_SERVER_PORT` / `PORT`, default 4096),
fallback is the Zen Go usage endpoint via the probe token
(`src/shared/usage.js`). The panel holds no token and makes no network
calls — it only reads this file.

The router-sync file `<project>/.opencode/.modelselect-cache/routing-sync.json`
(`{"sync": true|false}`) gates the per-turn `~/.config/openchamber/routing.json`
refresh (the on/off/auto modes are gone). Default ON — only an explicit
`false` pauses it. The external `~/.config/openchamber/modelselect.json`
`mode` key is no longer read (its autoset flags — `autoSmallModel`,
`autoWalkthroughModel`, `smallModelTask`, `walkthroughModelTask` — still
configure the sync):

```json
{
  "autoSmallModel": false,
  "autoWalkthroughModel": false,
  "smallModelTask": "small-model",
  "walkthroughModelTask": "review"
}
```

Before routing on every turn (the `prompt` + `context` hooks) the plugin
best-effort syncs OpenChamber's `~/.config/openchamber/routing.json` from
the caches above (`src/shared/routing.js`, writes only on diff) — but only
while the router sync is ON. The write is skipped silently when
`~/.config/openchamber` doesn't exist — the plugin never creates
OpenChamber's config itself.

Routing itself is now keyed off the session's model, not a mode: the
virtual `auto` anchors (below) are the switch. Only sessions on one of
those refs route (announce + status + overlay); every other model is the
user's hands-off choice. The router sync merely decides whether
OpenChamber's `routing.json` stays refreshed.

When `autoSmallModel` is true the sync writes the virtual
`modelselect/auto-small` anchor into OpenChamber's `settings.json` +
`preferences.json` as `smallModelOverride` (with
`smallModelUseDefault: false`); the proxy then resolves the
`small-model` chain per request and retries failed candidates internally.
When `autoWalkthroughModel` is true it writes the resolved concrete
`walkthroughModelTask` model as `walkthroughModelOverride` (the Settings
→ Sessions → Changes Walkthrough Model row — the per-panel Walkthrough
model picker defaults to the small model, so keeping the small override
fresh covers it too). Both follow the same go/free preference (and the
per-model free-exhausted latch) as the routing categories, and both write
only on diff.

## Host detection (OpenCode vs standalone)

The plugin needs to know whether its OpenCode server is serving an
OpenChamber client (web/desktop/mobile app) or a standalone session (TUI,
`opencode run`, SDK embeds). Detection order — the first decisive source
wins:

1. the `openchamber` option — `on` forces OpenChamber, `off` forces
   standalone, `auto` (default) falls through;
2. the `MODELSELECT_OPENCHAMBER` env — `1|true|on|yes` / `0|false|off|no`;
3. the session map —
   `<project>/.opencode/.modelselect-cache/openchamber-sessions.json`,
   `{version:1, sessions:{<sessionID>: lastSeenEpochMs}}`, written only by
   the Work Status extension (single writer: the extension writes, the
   plugin reads). A fresh entry (≤ 30 days old) means an OpenChamber
   client has used this project. This is the mobile-proof signal:
   extensions do not load on the mobile app, but the web/desktop session
   records its activity into the same map file (same server, same
   project);
4. otherwise — standalone.

The startup log names the outcome (`host=standalone/default`,
`host=openchamber/session-map`, …) and `/modelselect` re-reports it per
session. Detection only feeds that status line — per-turn routing always
keys off the session's actual model, and the virtual model below
registers in every host.

## Virtual provider `modelselect` (`auto-rosetta` + `auto-small` + specialized `auto-*` anchors; legacy `auto-free-first` / `auto-go-first` deprecated)

> **Deprecated:** `modelselect/auto-free-first` and `modelselect/auto-go-first` are deprecated. Migrate to `modelselect/auto-rosetta` (inherits the configured preference) or a specialized anchor. They remain selectable during the deprecation period and emit a console warning when used.

Ten additional anchors route specialized non-chat model types:
`modelselect/auto-tts`, `modelselect/auto-speech`,
`modelselect/auto-embedding`, `modelselect/auto-music`,
`modelselect/auto-decision`, `modelselect/auto-router`,
`modelselect/auto-tool-call`, `modelselect/auto-image`,
`modelselect/auto-video`, `modelselect/auto-transcription`. Each maps to a task
type of the same name and is gated by the model-type compatibility rule, so a
chat model never answers a TTS/image/etc. request. Chat-typed anchors
(`auto-router`, `auto-tool-call`) dispatch through the proxy like the legacy
anchors; the others use proxy pass-through for their native endpoints
(embeddings, audio/speech, audio/transcriptions, images, videos), and
`auto-decision` dispatches natively to the systemone base. None of these
introduce voice input, speech recognition or microphone capabilities.

The plugin auto-registers a single `modelselect` provider in every host
(idempotent remove + add on each catalog replay) with one model per
auto-preference — `modelselect/auto-free-first` pins free-first (deprecated),
`modelselect/auto-go-first` pins go-first (deprecated) — plus
`modelselect/auto-small`, the anchor autoset writes to the Small Model
row, and `modelselect/auto-rosetta`, an OpenAI Responses-facing anchor
that proxy-translates to the selected upstream protocol. `auto-small`
inherits the configured free/go preference but always resolves the
`small-model` task chain. `auto-rosetta` inherits the configured free/go
preference and uses the normal task routing rules. Selecting a session
anchor makes that session route on every turn — the picker *is* the switch:

- the session stays on its virtual anchor for its whole life:
  `event.model` is never mutated to the real pick and `switchModel` is
  never called for routing — the provider's baseURL points at the
  plugin's localhost proxy (`plugin/src/proxy.js`), which forwards each
  request to the real Zen/Go base. The proxy is why a single provider
  works: OpenCode pins the dispatch endpoint to the session provider
  and the two real bases differ, so the virtual provider IS its own
  endpoint;
- `modelselect/auto-small` is the default Small Model target when
  `autoSmallModel` is enabled. Stateless Small Model / title / generate
  calls have no session headers, so the proxy resolves the `small-model`
  chain itself: a dead candidate is classified (and latched only for a real limit), then the
  next candidate is tried inside the same request. The caller sees the
  first working response, not the host's generic "Small Model could not
  complete this action" error;
- the `http.request` hook stamps the resolved pick into
  `x-modelselect-*` routing headers + body per physical attempt. It
  resolves on the spot when no pick exists yet and re-resolves under a
  fresh exhaustion latch, so armed retries carry a live decision too.
  All picks flow through the same proxy whatever their provider —
  sessions never leave virtual mode;
- picks on a different Zen wire protocol than the provider default
  (from the config's `endpoints` map — `responses` for e.g.
  `muse-spark-1.3-contributor-free`, `messages` for the Claude and
  Qwen-plus rows) also re-point the virtual model's catalog `api` to the
  matching AI SDK package per turn, so OpenCode's route — URL, body
  shape and stream decoder — matches the pick. Without it those models
  fail with `ModelProtocolUnsupported` on chat/completions. Google picks
  (per-model `.../google/v1beta/models/<id>` routes, token `google`)
  additionally override the entry's `settings.baseURL` to the
  provider's Google root (derived from the live upstream base — the
  driver appends its own `v1beta/models/<id>` path), so they dispatch
  natively instead of through the OpenAI-base proxy; leaving a google
  pick drops the override again. A built-in
  fallback covers known non-chat models when the cached config predates
  the map. Picks with no servable endpoint (`omen-alpha`,
  `systemone` — neither `chat`/`responses`/`messages`/`google`) are
  filtered to the next ranked model in the same tier
  before dispatch, so a top-scored but undispatchable pick
  never goes on the wire. A
  `ModelProtocolUnsupported` — or a bare `HTTP 404` with model context,
  the same wrong-route failure without the wording (first-turn race,
  warming/title aux request, unmapped pick) — re-syncs the `api`
  and retries once (virtual sessions only, never latched). When the
  re-synced retry would still dispatch on the pinned virtual chat route,
  the retry fails soft instead: the session is persisted onto the
  resolved real pick via `switchModel` (best-effort) so the retried
  attempt uses the real provider's native route — later turns on that
  session are hands-off, and the status file records the landing
  (`source` gains `+protocol-failsoft`). The proxy
  preserves the driver's path when forwarding, so protocols keep
  working end to end;
- the `protocol` map is the wire contract, separate from the `endpoints`
  route label: `custom` is the Console partner route, never a protocol.
  Rosetta eligibility uses `protocolFor(...) ?? endpointFor(...)` (the
  provider-default `chat` only when neither is known), so a partner model
  that speaks `chat` is translatable while `decisions` / `systemone` and a
  `custom` route without a declared protocol stay excluded. `http.request`
  stamps the declared protocol in `x-modelselect-protocol`; the proxy uses it
  to translate `/inference/custom` partners whose protocol is translatable and
  forwards undeclared / `decisions` / `systemone` routes unchanged, and the
  routing chain excludes variants whose protocol is incompatible with the
  dispatch path (`protocol incompatible (<protocol>)`);
- `modelselect/auto-rosetta` is an OpenAI Responses-facing virtual model
  (`@ai-sdk/openai`, endpoint `responses`). The proxy translates Responses
  requests to the selected upstream protocol and translates responses/stream
  events back to Responses. Rosetta is primary; on Rosetta request/response/stream
  translation failure the proxy tries `llm-bridge` for the same operation (if both
  fail, the original Rosetta error/behavior is preserved). Translation is gated to
  auto-rosetta only; legacy anchors and the specialized model-type anchors keep
  their own dispatch (proxy pass-through or native SDK). Canonical flow:
  `docs/routing-flow.md`.

  Dependency/runtime: `@zenmux/rosetta-ai` (`1.0.49`) is primary and `llm-bridge`
  (`2.0.1`) is the fallback translator, both pinned in `plugin/package.json`.
  Rosetta declares `engines.node >=22` while this plugin still advertises `>=20`;
  the libraries are loaded lazily, so the plugin itself still starts on Node 20,
  but auto-rosetta translation needs Node 22+. CI uses Node 26.

  Supported target matrix (from `x-modelselect-endpoint`):

  | Target | Upstream path | Representable content parts | Notes |
  | --- | --- | --- | --- |
  | `chat` | `/chat/completions` | `input_text`, `output_text`, `input_image`, `input_audio`, `input_file` | Chat Completions / openai-compatible |
  | `messages` | `/messages` | `input_text`, `output_text`, `input_image` | Anthropic Messages; audio/file parts unsupported |
  | `google` | `/v1beta/models/<id>:generateContent` | `input_text`, `output_text`, `input_image` | Gemini REST; never uses the native Google baseURL |
  | `responses` | `/responses` | all (passthrough) | no converter, no rewrite |
  | anything else | — | — | candidate is skipped for auto-rosetta |

  Known limits: hosted (non-`function`) tools are mapped for `chat`/`messages`
  but dropped for `google` — use function tools for portable behavior.
  Any unrepresentable content part fails with `ROSETTA_UNSUPPORTED_FEATURE`
  instead of being silently truncated; the exception is raw reasoning: a
  reasoning item's `content` parts, a reasoning summary's text, and a
  chat-source message's `reasoning_content`/`reasoning` fields are dropped
  (not rejected) on every non-chat target, while chat keeps rejecting
  reasoning content parts and preserving summaries/message reasoning fields.
  Upstream errors keep their status in a
  Responses-shaped `error` envelope. A translation failure fails over to the
  next eligible stateless candidate (explicit `502` when the chain is
  exhausted); required user content, tool calls/results and terminal errors
  are never silently dropped.

  The source shape is honored: an already-chat-shaped body (aux/warming
  traffic on the chat wire path) keeps its `messages` prompt instead of being
  translated as Responses and emptied; an instructions-only request carries
  its text into `messages`, and a request with no conversation at all is
  refused locally with `ROSETTA_EMPTY_REQUEST` rather than forwarded empty.
  A translated stream that dies mid-flight ends with an explicit Responses
  `error` event (never a silent truncation), and an unparseable upstream body
  fails with `ROSETTA_INVALID_RESPONSE` instead of being relayed untranslated.
- requested media shape the pick: prompt attachments (`files`) and
  non-text message parts (`image`/`file`/audio/video) are detected per
  turn and the resolver prefers the best-ranked model whose live-catalog
  `capabilities.input` serves every requested modality (unknown
  capabilities are fail-open). The virtual entry's `capabilities` sync
  to the live pick each turn (the static registration advertises
  `text`/`image`/`pdf`), and the status file records the turn's
  `media`;
- there is no mode gate — a virtual pick routes every turn regardless of
  the router-sync toggle (the toggle only gates the `routing.json`
  refresh);
- free-tier exhaustion arms the forced retry without moving the session;
  the retried dispatch re-resolves through the same routing headers,
  where the fresh latch prefers go;
- thinking level: all virtual models register the six config think
  levels (`default`, `minimal`, `low`, `medium`, `high`, `xhigh`) as
  picker variants, and each routed turn syncs the task's `think` hint
  onto the virtual entry (`settings.reasoningEffort` +
  `body.reasoning_effort`, same wanted-state pattern as the protocol
  `api` patch) — so the task hint is the dispatch default. Selecting a
  variant on the session ref overrides it for that session: the host
  merges the variant overlay over the model-level values at dispatch
  time (and `variant: default` maps to no overlay, i.e. back to the
  task hint). The effort fields ride the request body untouched through
  the `http.request` rewrite and the proxy (both only touch
  `body.model`); `suggestOnly` never patches the catalog. The status
  file records both (`think` = task default, `variant` = manual
  override), and the Work Status view shows the effective level;
- `title`/`compaction`/`generate` requests follow the session's last
  resolved pick (resolving one on the spot when no primary turn has run
  yet — the raw virtual entry must never dispatch), except when that pick
  is freshly latched: it is re-resolved first, because an aux request has
  no retry hook to move off a dead model. Aux hooks never mutate the
  session model either.
- **Hook-provided answers (OpenCode `>=2.4.4`, bundled or external
  server).** `session.http.request` may carry `event.response` set by
  another plugin. Above the floor the plugin treats a set response as
  the answer for that request: it returns the response unchanged (no
  body re-encoding), skips upstream transport, and records
  `source = <pick>+intercept` in the session status without persisting
  a model pick, override, or anchor change; repeated physical attempts
  in one turn are deduped and the next turn resolves through the same
  virtual anchor. With no response set — or below the floor, or an
  unknown host version — normal proxy routing and failover run exactly
  as before. Only classification and outcome are logged, never response
  bodies, request bodies, or credentials. Flow schema and current/target
  diagrams: `docs/routing-flow.md`.
- **Proxy body floors (bundled or external server).** Gzip request bodies are
  handled whenever `Content-Encoding: gzip`/`x-gzip` is present — there is no
  OpenCode-version gate (`>=2.4.3` is the host release that starts sending
  gzip); undecodable/unsupported encodings are terminal 400s, never forwarded.
  The prompt-cache prefix behavior (leading `developer` item in a Responses
  `input`, captured once and restored byte-identical on passthrough or into
  the target's system slot after translation) applies only on OpenCode
  `>=2.3.2`; below the floor, or with an unknown host version, handling is
  unchanged. See `docs/routing-flow.md` (Local proxy request handling).

Each virtual `limit` comes from the gateway model list's `context_length`
and `max_completion_tokens` (or its `limit`/flat equivalents): there is no
hard-coded virtual window. The host requires a `limit` on every model (its
wire schema rejects one without, and compaction reads `limit.input`), so
when the gateway publishes none the anchor carries the unknown box
(`context: 0, output: 0`, which the host treats as an unknown window), the
gap is recorded in `.opencode/.modelselect-cache/catalog-miss.json`
(`source: gateway-limits`), and the per-turn sync refines the entry to the
picked model's effective limit.

Known first-turn gap: the announce line for a virtual pick starts from
turn 2 — the prompt hook runs before the context hook marks the session
(pinned by a test).

## `/modelselect` command

A chat command (registered via `ctx.command.transform`):

- `/modelselect` — status: router-sync state, session on/off, host + source for this
  session, the session's pick (virtual or persisted), and the last routed
  pick from the status file. Output goes through a synthetic message (no
  model turn, no tokens), falling back to a steered prompt.
- `/modelselect help` — list all commands, arguments, on/off aliases, wait
  syntax and recorder subcommands (including `done --issue`). Does not change
  routing state; uses the same synthetic delivery and prompt fallback as status.
  Unknown arguments point to this help.
- `/modelselect off` — disable modelselect for this session (persists across
  restart). Clears auto-origin/provenance, cancels armed waits, and clears
  pending failover/rate-limit retry state. When the session is on a
  `modelselect/auto-*` anchor, switches it to the last resolved concrete pick
  (or fallback) so traffic leaves the plugin proxy. While off, routing,
  anchor-restore, request stamping, waits, and failover/retry actions are
  skipped for that session (in-flight retries recheck before overriding).
- `/modelselect on` — re-enable modelselect for this session (clears the
  disabled flag). Select a `modelselect/auto-*` model to resume routing.
- `/modelselect sync on|off` — writes the router-sync file
  (`{"sync": true|false}`) and echoes the new state.
- `/modelselect doctor` — runtime catalog health: age of the runtime
  inventory (live `/api/model` probe, or the in-process `ctx.model.list()`
  snapshot when the probe cannot authenticate), registry variants it does
  not serve, and recent
  catalog misses recorded in `.opencode/.modelselect-cache/catalog-miss.json`.
  A ref that is published remotely but absent from the runtime inventory is
  skipped in the chain (the next candidate is used) and, if it still fails at
  dispatch, skipped for one forced retry. No provider aliasing, quota latch
  or session-model switch is involved.
- `/modelselect wait [ref] [duration]` — arm the manual wait (see
  [Waiting for a model](#waiting-for-a-model-modelselect-wait));
  `/modelselect wait stop` disarms it.

The command word is optional: `modelselect off` and a bare `off` behave
the same.

## Waiting for a model (`/modelselect wait`)

A manual, session-scoped wait for a rate-limited model — separate from the
in-turn `rateLimitRetryBudgetMs` path, which never leaves the turn:

- `/modelselect wait` waits for **any model in this session chain** (the
  session's actual model first, then the configured chain).
  `/modelselect wait <provider/model>` waits strictly for that ref.
- `/modelselect wait [ref] [duration]` caps the wait (`30s` / `15m` / `2h` /
  bare ms; either order). The duration is only the **give-up deadline**
  (default `waitMaxMs`, 12h): the wait wakes at the earliest latch expiry,
  never sleeps for the whole cap.
- On wake, when the last turn ended in a failover error the stored prompt is
  re-sent automatically (`delivery: 'queue'`) and the wait watches the
  restart; without a failed turn you get `model available — resend to
  continue` instead. A restart that dies again over a failover error re-arms
  the wait with the cap reset from that failure, so one armed wait rides out
  a run of rate-limited restarts.
- Give-up at the cap emits the remaining blockers
  (`[modelselect] wait gave up after cap — still blocked: …`) and goes idle.
- Stops on `/modelselect wait stop`, a new user prompt, a manual model
  switch, or session dispose. Never sleeps through a disposed plugin: the
  timers are unref'd.

State lives in two single-writer files under
`.opencode/.modelselect-cache/`: the plugin owns `wait-<sessionID>.json`
(published for the OpenChamber Work Status row), the extension's service
owns `wait-requests.json` (the panel's arm/disarm clicks, which the plugin
polls at most every 30s and applies once each by nonce). Neither process
writes the other's document.



## Recorder (provisional scores)

Manual command for capturing how a single model behaves in a real session and
producing a provisional score draft (no virtual anchor involved):

- `/modelselect recorder start` — list candidate refs.
- `/modelselect recorder pick <N|ref>` — pick a candidate and start recording.
- `/modelselect recorder list` — show candidates and active recording.
- `/modelselect recorder status` — event count and ledger/proposal paths.
- `/modelselect recorder done [notes]` — compute and write the provisional draft, then clear.
- `/modelselect recorder done --issue` — transport the proposal as a GitHub issue with marker `<!-- modelselect-recorder-proposal:v1 -->` and label `recorder-proposal`; approve via `/approve recorder <sha256>` (owner only). `gh` auth comes from your local login; no token stored.

Ledger: `<cacheDir>/recorder-<session>.json`. Proposal: `<cacheDir>/recorder-proposal-<session>.yaml`.

**Warning:** the resulting scores are provisional (confidence/sample-size tagged)
and are never auto-applied to `config/model-scores.yaml`. Verify with secondary
sources before adopting.

## Limit failover / free-tier fail-soft

Zen publishes no free-quota endpoint (upstream
[anomalyco/opencode#18648](https://github.com/anomalyco/opencode/issues/18648)
is still open), so exhaustion is detected from the real failed request —
there is deliberately no probe. Failures are classified through a shared
failover decision table (catalog-miss, protocol-mismatch, rate-limit, quota,
paid-limit, auth, transport) that decides latch, retry, availability refresh,
re-resolve, reporting, and terminal behavior.

When a `primary` model call comes back with a classified failure, the plugin:

1. registers a PER-MODEL latch when policy requires it in
   `<project>/.opencode/.modelselect-cache/free-quota.json`
   (`{version: 2, models: {"<provider/id>": {at, until, kind, …}}}`) —
   while fresh for that model, routing sync and `resolveModel` skip it.
   Spent quota uses a 12h window; transient rate limiting uses a 1h window.
   Catalog-miss and protocol-mismatch do not write quota latches.
2. arms a forced retry. Each retry re-resolves the whole provider chain,
   skipping all refs that session already failed on, preferring another
   provider and then free models. Runtime failover exhausts eligible chain
   candidates before fallback/terminal. A single episode is bounded by the
   configured attempt cap; if the cap is reached before exhaustion, the plugin
   reports degraded exhaustion with attempted/remaining counts and does not
   silently select `fallbackModel` unless policy allows.
3. keeps virtual `modelselect/auto-*` sessions on their anchor. Protocol
   fail-soft may land on a real model for immediate rescue, but the anchor is
   restored at the next prompt boundary after a successful landed turn, and
   also restored/retried from a clean episode after a landed failure.
4. writes status for every resolved pick change (including inline request
   guard re-resolves and fail-soft outcomes) and emits deduped failover reports.

Same-model provider variants are re-ranked freely when quota/availability
refresh changes eligibility; no session-sticky variant pinning is applied.

Each window runs from its first detection; a stronger failure on the
same model (exhaustion over a rate limit, auth) may extend it to the
longer window, never shorten it, and a same-kind repeat keeps the
original window. After it expires, the next real failure may register
again (the "new check").
Any retry-hook error arms the same cascade. `suggestOnly` still latches +
resyncs routing but
never switches the session. The Work Status view shows a `free exhausted`
badge while the latch is fresh and one countdown row per freshly latched
model.

## Trial run without side effects

Point OpenCode at the plugin with `suggestOnly: true` and use the session
normally: every turn resolves task-type, tier and model exactly as it would
in production, but nothing is switched — the only effect is one console
line per turn:

```jsonc
// opencode.json / opencode.jsonc — OpenCode v2
{
  "plugins": [
    { "package": "./plugin", "options": { "suggestOnly": true, "tier": "auto" } }
  ]
}
```

Watch the OpenCode logs for lines like
`[modelselect] (suggest-only) task=review tier=free would-select=opencode/… current=…`.
Compare `would-select` with `current` over a few real sessions; when the
picks look right, flip `suggestOnly` back to `false` (or remove it) to let
the plugin route for real.

## Develop

Work from a live checkout — no npm publish needed. Clone this repo and
point OpenCode at the `plugin/` directory with a relative or absolute
path:

```jsonc
// OpenCode v2 (key is plural "plugins"; also loads .opencode/plugins/)
{ "plugins": [{ "package": "/abs/path/to/opencode-modelselect-action/plugin", "options": { "tier": "auto", "verbose": true } }] }
```

OpenCode loads the plugin at startup, so restart (or reload) OpenCode
after every code change — there is no hot reload. The package root
`/index.js` is the v2 `{ id, setup }` definition (`src/v2.js`); shared
logic lives in `src/shared/` (`detect.js` for task-type heuristics,
`select.js` for options, config cache and tier resolution, `host.js` for
host detection and the session-map read).

Suggested debug setup while developing: `verbose: true` to see each pick,
`taskType` pinned to skip inference when testing tier/config changes,
`suggestOnly: true` to trial routing without switching models, and
`configRefreshMinutes: 0` (or deleting
`<project>/.opencode/.modelselect-cache/`) to bypass the 24h config
cache. Validate with `node --check` on touched files and
`npm test` inside `plugin/` (runs `node --test test/`).

To add a new part: a new task-type starts in `config/task-types.yaml`
plus regenerated `data/model-config.json` (the task meta inside each
entry feeds the Jev `choice` criteria automatically — no plugin
change needed); a new detection signal goes
in `src/shared/detect.js` with a case in `plugin/test/plugin.test.js`; a
new option goes through `normalizeOptions` in `src/shared/select.js`
(including its aliases/defaults) plus docs in the Options table above and
tests. Keep the routing constraints verified against the SDK types:
mutate `providerID`/`id` in place, never reassign the model object; keep
stickiness per session; leave `title`/`compaction`/`generate` requests on
their own models (virtual `modelselect/auto` sessions excepted — they
never persist).
