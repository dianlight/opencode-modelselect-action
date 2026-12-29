## [Unreleased]

### Added
- **Manual model wait** (`/modelselect wait [ref] [duration]` and `/modelselect wait stop`). Waits until the target ref — or any model in the session chain when no ref is given — clears its rate-limited latch: the wait wakes at the earliest latch expiry and the duration is only the give-up cap (default `waitMaxMs`, 12 h), never the sleep. When the last turn ended in a failover error the stored prompt is re-sent automatically (`delivery: 'queue'`); otherwise the chat reports `model available — resend to continue`. A restart that fails over again re-arms the wait with the cap reset from that failure; at the cap the wait reports the remaining blockers and idles. Cancels on a new prompt, a manual model switch, session dispose, or `wait stop`. Separate from the in-turn `rateLimitRetryBudgetMs` path, which is unchanged.
- **Work Status `Wait` row with an arm/stop toggle.** The always-drawn row shows `idle` (arm button, default 12 h cap) or the remaining cap (`2h 0m left`) with a stop button, and `restarting` while an auto re-send is being watched. The button posts the new `wait-arm` control; intent crosses to the plugin through `wait-requests.json` (service-owned, per-click nonce, polled by the plugin) and live state through `wait-<sessionID>.json` (plugin-owned) — one writer each, so the two processes never clobber each other.
- **`waitMaxMs` plugin option** (default `43200000` = 12 h, accepts `wait-max-ms`): the cap for `/modelselect wait` and the Work Status arm button, settable in the plugin config and the extension's Plugin tab; a duration given on the command is clamped to it.
- **Upstream 403 diagnosis in synthetic envelopes.** The proxy stamps `modelselect_upstream_status` and a redacted machine-code-only `modelselect_upstream_code` onto the retryable 503 envelope, and the session hooks carry `upstream HTTP <status> (<code>)` into the exclusion log (no provider prose or credentials). 403 bodies with credential/entitlement evidence latch `auth` for 1h; other 403s stay non-latching and retryable.
- **Recorder commands** (`/modelselect recorder start|pick|list|status|done`) and provisional-draft semantics. Records the model actually dispatched in a session, writes a ledger `<cacheDir>/recorder-<session>.json` and a provisional proposal `<cacheDir>/recorder-proposal-<session>.yaml` with confidence/sample size. Never auto-applied to `config/model-scores.yaml`; secondary-source verification required.
- **Recorder proposal transport** (`recorder done --issue`): transports a finished proposal as a GitHub issue (marker `<!-- modelselect-recorder-proposal:v1 -->`, label `recorder-proposal`, sha256), approved via owner-only `/approve recorder <sha256>` comment; repo-local workflow opens/updates PR `recorder-proposal-<n>` with PROVISIONAL scores. No token stored in plugin.


### Changed
- **Raw reasoning is dropped, not rejected, on non-chat rosetta targets.** A chat message's `reasoning_content`/`reasoning` fields, a reasoning item's `content` parts, and a reasoning summary's text no longer fail translation with `ROSETTA_UNSUPPORTED_FEATURE` for targets `messages`/`google`/`responses`; they are dropped (chat still rejects reasoning content parts and preserves summaries/message reasoning fields). The selection-time exclusion of messages/google rosetta targets for reasoning tasks is removed accordingly.
- **Accurate exclusion gates and retry deadlines.** The copied exclusion log now names the actual gate (`free-quota latch` for a per-model latch, `shared 429 backoff` for the account-wide 10-minute backoff) and reports that gate's own deadline, with `evidence until` for the 1-hour log retention. Unlatched `unknown`/`transport` failures (e.g. unclassified upstream 403s) no longer display a misleading `free-quota latch` / 1-hour quota countdown.
- **Custom-route partners use their declared wire protocol.** `http.request` stamps `x-modelselect-protocol`, `rosettaTarget` governs both chain eligibility and the `http.request` guard (including stateless rosetta), and the proxy translates `/inference/custom` partners whose declared protocol is translatable instead of rejecting them with `unsupported target custom` or passing Responses bodies through unchanged.
- **Deprecated `modelselect/auto-free-first` and `modelselect/auto-go-first`.** Both remain selectable during the deprecation period and emit a console warning when used. Migrate to `modelselect/auto-rosetta` or a specialized anchor. Planned removal and cleanup tracked in OpenSpec change `retire-auto-free-go-first-anchors`.

## [1.4.0] - 2026-12-15
### Changed
- **Published routing contract deduped from five files to two.** `data/model-config.json` is now the sole task contract (slim `{model, score}` tier
  rankings, task meta merged into each entry, v2 task view derived from
  `ranked` at runtime) and `data/model-registry-v2.json` the sole inventory
  (v1 chain consumers flatten its variants via `core/catalog.js`). Retired:
  `data/model-config-v2.json`, `data/provider-catalog.json`,
  `data/task-types.json` and the write-only `data/benchmark_results.json`.
  Costs/capabilities are read from the inventory (budget walk included)
  instead of being repeated per task. `config/` remains the hand-authored
  input layer only; `data/` remains generated only.
- **Work Status section: accordion controls, chain positions and error log in
  tooltips.** The model-list and Exhausted-details toggles are now icon-only
  (`▾` / `▴`) buttons whose words live in the row tooltip, and their rows show
  a down/up chevron like the other accordion sections; the `Force update`
  action is an icon-only `⟳` button with its words in the tooltip. Chain rows
  are prefixed with their position (`#2 provider/model`), and a row with a
  persisted redacted exclusion log shows a one-line `log:` excerpt (HTTP
  status, gate, newest message) in its hover tooltip.

### Added
- **Console partner models as routing candidates.** The maintenance candidate
  universe is now the union of the public Zen/Go catalogs and every active
  Console model (Zen, Go and partners). Partner rows are provider-scoped
  `<provider>/<model>` refs on the custom inference route
  (`/inference/custom/<conn_id>`), so a bare id shared with an engine model
  never collides. `custom` is a first-class wire protocol (`ROUTABLE_TOKENS`,
  `ROUTABLE_ENDPOINTS`, `ENDPOINT_PACKAGES`), the provider-scoped `endpoints`
  key wins over the historical bare-id key, `endpoint_paths` publishes the
  custom base per ref, and requests on that route authenticate with the
  OpenCode console credential instead of the partner's own key.
- **Auto chain in the Work Status section.** When the open session is on a
  `modelselect/auto-*` anchor (`auto-free-first`, `auto-go-first`,
  `auto-rosetta`), the section lists the models chain from the first
  candidate to the model actually used, in reverse (used first), each row
  coloured by its state (used, failed, blocked, standby, skipped) with rank,
  reason, score, cost and context in its tooltip. The used row's badge names
  the anchor and its tooltip carries Think, Jev, Source, limits and caps; at
  most eight chain rows show, plus a `+N earlier candidates` note.
  `GET /status` now follows the host's `sessionId` when it sends one
  (OpenChamber >= 2.9) and falls back to the newest project pick on older
  hosts, and the plugin status file records the session's `anchor`
  (`modelselect/auto-*` or null).

- **The usage card covers the whole virtual provider, not only Go.**
  `POST /quota` reports the Go rolling/weekly/monthly windows plus one compact
  entry per model in the routing chains, titled
  `<model-slug>[<provider tags>] <usage>` (`gpt-5-6-luna[GO,ZEN] monthly`,
  `retry 8h 24m`, `no data`) so a model served by several providers reads as one
  short line. The slug is the identity the rest of modelselect uses, not the
  registry display name.
  The usage is the most binding local state (latch, Console budget, Go window,
  availability). `contributes.quota.providers` now asks the host for the
  `opencode` and `opencode-go` keys, so Go usage refreshes live (60s throttle)
  instead of waiting for the cached snapshot.

- **Exclusion detail in the Models tab.** An excluded row now carries an
  alert icon that opens the cause, the gate (latch, Go quota, cap, provider
  allowlist, inventory, off-side), the latch window and the plugin's redacted
  error log (HTTP status, message, response body) inline, with a `Copy log`
  button. The plugin persists the evidence in a bounded
  `exclusion-log.json` (2 KB bodies, four events per ref, one hour after the
  last event or the latch window, credentials redacted) and `GET /chain`
  attaches it per row.

### Changed
- **Actions rely on host readiness instead of port guessing.** OpenChamber
  >= 2.8.2 runs extension actions only once the app is up, so the service no
  longer probes `OPENCODE_PORT` / `OPENCODE_SERVER_PORT` / `PORT` / `4096` or
  POSTs a forced `/api/location/reload` after config writes. The
  `config-reload` status control is gone, and a plugin save or tier change
  answers without a reload field; OpenCode applies the new options on its next
  config reload or restart. The routing-refresh throttle is unchanged.
- **Work Status rows are collapsible and quieter.** The auto chain now opens
  closed around the used model (its title) with a `Show all N` / `Hide list`
  button; the `Go monthly` row is gone (the per-model Console budget rows
  carry the same quota); fresh free-tier latches fold into one generic
  `Exhausted N` row whose `Show details` opens one note per latch; the
  `Updated` row carries a `Force update` action that drops the service's short
  caches and syncs `routing.json` once when the router is on. The `Delivery`
  row moved next to the Tier select and now carries an activity icon and a
  tone dot (`running` info, `idle` success, `failed` error, `waiting` and
  `retrying` warning). Standby chain rows
  explain their place (`failover #N of M`) and their tooltip adds side,
  output and the usage-bar label.

### Fixed
- **A console provider forwards to its console upstream, not a bare catalog
  slug.** When the provider registry exposes both `freemodel` and
  `console-freemodel`, the proxy used whichever base was captured first and
  sent the OpenCode key to an unconfigured direct endpoint (`401 Unauthorized
  - Invalid token`). `upstreamFor` and `tokenForProvider` now prefer the
  `console-<slug>` runtime entry, so a provider configured through the
  OpenCode Console resolves to the OpenCode proxy with the OpenCode API key.
- **An empty wallet is a limit, not an auth rejection.** Zen and Go answer
  HTTP 401 with `{"error":"Insufficient balance"}` when the account cannot
  pay. That body now latches as `paid-limit` / `free-exhausted` (the 12h
  quota window) instead of `auth`, so the Models tab and the failover reason
  stop saying "auth rejected" for a valid key. A 401 that really is a rejected
  credential (`Invalid credential`, `Unauthorized - Invalid token`, or any
  other 401 body) keeps its own 1h `auth` latch.
- **A latched pick is never dispatched again on aux/warm requests.** The
  `generate` hook and the `http.request` reuse guard used to re-resolve only
  when the stored pick was a free model with a fresh latch; an `auth` or
  `paid-limit` latch on a paid pick kept being stamped, and an aux request has
  no retry hook to move off it. Any fresh per-model latch (the shared `'*'`
  429 backoff only for a free-side pick) now forces a re-resolve.
- **The stateless walk fits the host's Small Model budget.** The walk deadline
  is 110 s instead of 180 s (the host aborts the send at 120 s for small
  prompts, so the old deadline could only be killed, never report). A
  candidate abandoned by the 60 s attempt timeout is ordered last for the next
  two minutes, so the same hung model is not retried first on every call.
- **A chat stream ending in `[DONE]` without a finish reason is reported as
  truncated.** The bare `[DONE]` is withheld and replaced by the explicit
  protocol-shaped error; the host's Chat decoder would otherwise raise its own
  "OpenAI Chat stream ended without finish_reason" after the `[DONE]` had
  already been relayed.
- **A chat-decoder truncation on an `auto-rosetta` session is treated as a
  wire mismatch.** The host must be on the Responses wire; its Chat wording
  means the virtual api was not synced, so the retry hook re-syncs it once
  (`+protocol-rosetta-resync`) instead of cascading through the chain as
  `invalid-output`.
- **A 429 now backs off the account once, not every model for an hour.** The
  free tier limits the key, not one model, so a rate limit writes a single
  shared latch (the legacy global `'*'` entry) for 10 minutes; the whole free
  side recovers together. The triggering model stays in the latch detail.
- **Stateless calls start from the last upstream that answered.** The proxy
  remembers the last successful upstream per virtual id and tries it first on
  the next warming/title/compaction call; only its failure re-walks the chain
  from the start. Verbose mode now logs one line per upstream candidate with
  its HTTP status, retry/terminal verdict and a short body excerpt, so the
  exact limit is visible in the log.
- **Failover report names the real cause.** A 401 latches with its own `auth`
  kind (1h) instead of `paid-limit`, and the status/chain views say
  `Auth rejected` (or `Paid limit`) instead of `Free tier exhausted` for those
  entries. A later generic host stream error (`error:provider.invalid-output`)
  never overwrites an already classified reason
  (`mergeFailureReason` in the shared core), and when the proxy hid the
  upstream status the fresh per-model latch supplies the cause: an upstream
  429 reports `rate-limited` instead of the symptom.
- **Truncated streams are now a first-class failover cause.**
  `provider.invalid-output` ("OpenAI Chat stream ended without
  finish_reason") classifies as `invalid-output` in the shared failover
  table: retry on the next chain candidate, never latch quota, and the
  report names `invalid-output` instead of the generic
  `error:provider.invalid-output`. The proxy's stateless classifier does
  the same for buffered 200 invalid-output envelopes. The retry tail also
  names the concrete failed ref from the session's last pick even when
  the virtual session is not yet marked (turn 1 / concurrent aux steps),
  instead of arming the virtual anchor itself and stalling the cascade
  on the same pick.
- **Console-connected providers route again (no more `modelselect proxy: no
  upstream for provider 'openrouter'` 502s).** Provider ids are canonicalized
  across the runtime inventory, availability maps and latch/failed-ref ledgers
  (`console-openrouter` ↔ `openrouter`, new `plugin/src/shared/provider-slug.js`),
  the runtime inventory falls back to the in-process `ctx.model.list()`
  registry when the HTTP `/api/model` probe cannot authenticate
  (password-protected server on a dynamic port; the snapshot is warmed at
  setup and never clobbered by an empty list), and the proxy's upstream map
  is captured from the provider registry (`editor.list()`, all console
  externals included) with a bidirectional `console-` alias in `upstreamFor`.
  A cross-provider pick such as a Rosetta sticky upstream now forwards
  instead of failing the stamped request hard.
- **`auto-rosetta` no longer loses its prompt or fails silently.** The proxy
  translates an already-chat-shaped source body from its actual shape (its
  `messages` prompt is kept), carries an instructions-only prompt into
  `messages`, and refuses a conversation-less request locally
  (`ROSETTA_EMPTY_REQUEST`) instead of dispatching it empty. A translated
  stream that ends without a terminal event (or throws) appends an explicit
  Responses `error` event, an unparseable upstream body fails with
  `ROSETTA_INVALID_RESPONSE` instead of being relayed untranslated, and a 4xx
  latches a model only on explicit quota wording (the generic `upstream_error`
  envelope is not a quota signal; 5xx keeps the upstream-failure hint).
- **`auto-rosetta` session-model stickiness hardened.** Failover for a
  `modelselect/auto-rosetta` session can no longer move it to a concrete
  model: `forceFailoverRetry` treats a rosetta session as always virtual
  (robust on turn 1), never calls `ctx.session.switchModel` to a concrete ref,
  restores `modelselect/auto-rosetta`, never rewrites `api.id` to the pick
  (stays `auto-rosetta` on the proxy), and never clears `auto-origin`.
  (Protocol fail-soft for the other anchors is unchanged.)
- **Upstream-inventory match.** The `chain failover` report no longer prints
  `; using X` when `X` is itself in the excluded set (`no usable candidate
  left`); a concrete model rejected by the runtime inventory isn't reported
  as the live pick. (`resolveModel` still returns it for `http.request`
  `inventoryRejects` catalog-miss recovery.)
- **`auto-rosetta` owns its upstream model errors (generalized `block429`).**
  A stamped rosetta request whose concrete upstream fails with a model error
  (usage limit, 401/403 auth such as "Model access is disabled", a removed
  404 endpoint, 5xx, embedded error envelopes) no longer relays the provider
  error to OpenCode. The proxy latches the concrete model for dead-model
  signals (quota verdict, 401/403) and returns a retryable modelselect error
  (503 `modelselect_upstream_quota` for 429, 503 `modelselect_upstream_retry`
  otherwise), so modelselect's `retry` hook drives chain failover; any host
  usage-limit or auth notification can only follow chain failover, not
  precede it. A plain 400 (the caller's malformed payload) still relays as
  `upstream_error`. (Stateless rosetta already walks the chain inside the
  proxy. Non-rosetta relay is unchanged.)

### Fixed
- **A translation failure on an auto-rosetta session no longer stops the
  turn.** When a target protocol cannot represent the request
  (`ROSETTA_UNSUPPORTED_FEATURE`), the proxy returned a terminal 502 provider
  error. It now returns the same stamped, retryable envelope as an upstream
  model error (503 `modelselect_translation_retry`,
  `modelselect_kind: invalid-request`, no latch), so the session `retry` hook
  walks to the next chain candidate and keeps the rosetta anchor. Aux/warm
  calls, which have no retry hook, remember the failed pick and re-resolve
  past it next time. Requests no candidate can fix (empty or malformed) stay
  terminal.

## [1.3.0] - 2026-12-02
### Added
- The modelselect plugin now publishes a daily **canary** release to npm
  (GitHub Packages) via the new `release-plugin-canary` workflow: when the
  `plugin/` tree changed since the last canary publish, it publishes
  `<stable>-canary.<yyyymmdd>.<seq>` (e.g. `1.2.0-canary.20261202.1`) with the
  `canary` dist-tag. Stable releases keep coming from `plugin-v*` tags through
  the tag-driven `release-plugin` workflow.
- `modelselect/auto-small` is now registered on the `modelselect` provider and
  is the Small Model anchor written by `autoSmallModel`. Stateless Small Model
  / title / generate calls resolve the `small-model` chain through the local
  proxy: a failed candidate is classified and latched, and the next candidate
  is tried inside the same request, so any responsive model in the chain can
  answer instead of surfacing the host's generic Small Model error.

### Fixed
- Autoset no longer replaces a virtual Small Model reference with a concrete
  pick. Only `modelselect/auto-small` is allowed in `smallModelOverride`;
  session anchors and all walkthrough overrides still resolve to concrete
  models.
- Maintenance now discovers Console providers through the Console model list
  API (`/console/api/v1/models`) instead of Console MCP. Workspaces whose OIDC
  token is rejected by `/console/mcp` with HTTP 403 no longer silently reuse
  stale external rows: connected providers (e.g. FreeModel, OpenRouter) reach
  `data/provider-catalog.json`, `data/model-registry-v2.json` and
  `docs/providers.md` again. No new long-lived secret is required.

## [1.2.0] - 2026-11-27
### Added
- `github-action-v2` accepts a `websearch` input written to both generated
  `opencode.json` files. `false` removes the web search tool from unattended
  runs; an object such as `{"provider":"exa"}` configures a search provider.
  The maintenance workflow passes `false` so its fix agent cannot call Web
  Search and cancel a provider-selection question it cannot answer.

### Fixed
- `modelselect/auto-*` models now work for stateless Small Model calls in
  OpenChamber and one-shot title/generate calls in OpenCode. The local proxy
  resolves a `small-model` pick when the session hooks cannot run, and autoset
  never writes a virtual id as a Small/Walkthrough override — it walks the
  ranked chain to a concrete model and repairs existing virtual overrides.
- `github-action-v2` now runs the V2 CLI's `opencode run` subcommand instead of
  `opencode github run`, which OpenCode 2.4.x rejects with `Unexpected positional
  argument: "run"`. The preselected model, optional agent and variant are passed
  as `--model`/`--agent` flags, the prompt as a positional message, and `--auto`
  keeps unattended runs from waiting on a permission ask. The v2 action no
  longer takes a token from GitHub's OIDC exchange itself; the workflow keeps
  doing that and passes the result as `OPENCODE_API_KEY`.

### Changed
- The plugin and the Work Status chain preview now include external providers
  configured in the OpenCode console (e.g. FreeModel, OpenRouter) by default:
  the `availableProviders` option defaults to an empty allowlist ("any
  provider the catalog knows about") instead of `opencode,opencode-go`.
- The Work Status section's fixed rows now carry Remixicon icons, and
  `Auto-update router` moved out of the 16-row budget into a header `controls`
  select (same `routing-sync` id and `on`/`off` values). Budget and latch rows
  get the freed slot; the extension now requires OpenChamber >= 2.7.2.

### Added
- Chat-visible chain exclusion reports: the plugin now prints why candidates
  were rejected when a pick lands on the fallback model and when a runtime
  failure moves the session to the next chain candidate (even with
  `announce=off`). Both GitHub Actions warn with the checked candidates and the
  exact exclusion gate when they fall back.
- Runtime model failover for explicit-model sessions: when a pinned model is
  rejected (disabled access, unavailable, exhausted, no credit, or any retry
  error), the plugin now switches the session to the next chain candidate,
  preferring a different provider, and forces a retry. Virtual/auto sessions
  keep routing through the proxy as before.
- New `github-action-v2` (root shim `action-v2.yml`): the union of the
  select-model action and `anomalyco/opencode/github`. It accepts both sets of
  inputs, installs OpenCode, writes the bundled modelselect plugin into
  `opencode.json` with those options, and runs `opencode run`. With an
  empty `model` it resolves the model first with the v1 select-model rules
  (the CLI validates MODEL before plugins load); the plugin then owns runtime
  failover and replaces a rejected model with the next chain candidate. The
  maintenance workflow now uses this action.
- Models preview rows and the Work Status Model tooltip now show each model's
  per-request context/output token caps and, for Go models, the per-plan
  monthly dollar allowance. Go's quota is a shared dollar allowance reported
  as a percentage, not a token budget; the UI says so explicitly.
- The `github-action-v2` action accepts a `permissions` input: a JSON array of
  OpenCode 2 permission rules appended to both generated `opencode.json`
  files, so unattended runs can pre-approve narrow resources.

### Changed
- The extension's settings panel and Work Status service now read and write
  plugin options in the user's **global** OpenCode config
  (`~/.config/opencode/opencode.json(c)`) instead of the legacy
  `~/.config/openchamber/opencode.managed.json`. That one entry works in
  OpenChamber and standalone `opencode` TUI alike. Writes are surgical JSONC
  edits, so comments and unrelated settings in your config survive.
- The shared routing core no longer reads the legacy managed config for
  `autoPreference`; it reads the global config only.

### Fixed
- Maintenance now uses the model-list APIs' native `cost.text.*.price` as the
  authoritative price source instead of the docs pricing HTML. A docs cell
  such as "$4.00 $2.00" shows the old and the discounted price together and
  could win over the API's current rate (e.g. `gemini-4-argon` was recorded at
  $4/$20 instead of $2/$10, `deepseek-v4.1-flash` at $0.30/$1.20 instead of
  $0.15/$0.60). All Go models now carry a price in `data/go_models.json`, and
  the per-plan `go.monthly_usage` dollar allowance stays in the registry. The
  docs pages are still read for the endpoint table and as a gap-filler.
- Maintenance now falls back to the catalog's native `cost.text.*.price` when
  a model has no row on the docs pricing page. Go-only models such as `hy4`,
  `hy3` and `qwen4-max` now carry real `$/1M` costs instead of being reported
  as unknown and excluded by `max-cost`.
- The Model select OpenChamber quota provider no longer sends `null` in
  `error`, `windows` or `models`; the host previously rejected the whole
  provider with "usage.read does not match its schema".
- The `github-action-v2` action now installs OpenCode 2 from
  `https://opencode.ai/v2/install` and replaces a cached 1.x binary; V1's
  installer silently downgraded it, which broke the V2 plugin API and config.
- The maintenance OpenCode task no longer hangs for an hour on a permission
  prompt when research writes scratch files under `/tmp`: the workflow
  pre-approves `/tmp/*`, instructs the agent to keep scratch files inside the
  workspace, and fails fast with a 15-minute step timeout.
- The coverage audit no longer reports embedding/image/video/realtime models or
  stealth models without public benchmark data as "missing scores". Decision
  models keep their fallback-score audit.

## [1.1.0] - 2026-11-18
### Added
- Provider-model v2 data layer in its own `-v2` files:
  `data/model-registry-v2.json` holds one entry per model with its
  free/non-free provider variants and costs, and `data/model-config-v2.json`
  holds `task-types-v2` (task -> model id references) plus `schema_version`.
  The v1 artifacts are kept; readers prefer v2 and fall back to v1
  (OpenSpec change `provider-model-v2`).
- Shared selection core resolves task -> model -> variant with runtime ordering
  (score desc, cost asc; free-first/go-first applied at selection time, engine
  provider wins exact ties) and is vendored to the plugin, extension and GitHub
  Action through `scripts/build-core.js`.
- README now links to the generated docs; the model and provider tables moved
  to `docs/models.md` and `docs/providers.md`.

### Changed
- The plugin now publishes to **GitHub Packages** as
  `@dianlight/opencode-modelselect-plugin` — GitHub Packages only hosts scoped
  package names. Update the `plugins` entry in `opencode.json` to the scoped
  name, and route the `@dianlight` scope at `https://npm.pkg.github.com` in
  your npm config to install it. The `release-plugin` workflow authenticates
  with the job's `GITHUB_TOKEN` (`packages: write`), so the `NPM_TOKEN`
  repository secret is no longer used.

### Fixed
- The `release-plugin` workflow actually publishes `plugin/`. It ran
  `npm publish --working-directory plugin`, a flag npm does not have: npm
  parsed `plugin` as a registry package spec and tried to publish the public
  package named `plugin` instead of ours.
- A Renovate bump of `@openchamber/sdk` no longer fails CI with "Committed
  bundles are stale". The extension bundles are committed build artifacts that
  inline the SDK, so a version bump changes them. The new `renovate-bundle.yml`
  workflow rebuilds the bundles on Renovate's pull requests and commits the
  result to the PR branch; the CI staleness check now also covers
  `background/main.js`.
- Extension bundles rebuilt against `@openchamber/sdk` 2.7.2.

## [1.0.1] - 2026-11-15
### Changed
- CI now authenticates to OpenCode with GitHub OIDC service auth instead of the
  long-lived `OPENCODE_API_KEY` secret: `opencode-maintenance.yaml` exchanges
  the job's OIDC token (`id-token: write`, audience
  `https://opencode.ai/console`) for a short-lived access token, exports it as
  `OPENCODE_API_KEY` for the select-model action and the OpenCode step, and
  refreshes it right before the long agent run. Requires an
  `OPENCODE_CLIENT_ID` secret; the `OPENCODE_API_KEY` secret can be deleted.
- The session-control answer is now **off by default**: the new
  `sessionAnswers` switch (Extension tab → Session control; persisted in
  `~/.config/openchamber/modelselect.json` as `"sessionAnswers": false`) gates
  the service's `POST /session-events` handling. With it off, every
  `permission-asked` / `question-asked` event is dropped unanswered; with it
  on, the 0.8.0 answer behaviour applies (allow once, fill computed form fields,
  page → session).
- OpenChamber extension 0.8.0, rebuilt against SDK `2.7.1`
  (OpenChamber PR 6379). The local service is now the extension's only owner
  of file I/O: the settings panel reads and writes through `GET/POST /config`
  and shows the models chain from `GET /chain`, so the package asks for **no
  `files` capability and no `filesystem` paths** — the approval dialog lists
  the local service and no file grant. The panel lost its file plumbing, its
  own chain resolution and the duplicated usage-formatting code; `panel/src/`
  is split into shell, tabs and field cells.
- The extension answers the agent's permission requests and forms for you
  (OpenChamber >= 2.7.1): `contributes.sessionControl.answers` puts the
  `sessionAnswers` line in the approval dialog, and the service subscribes to
  the `permission-asked` and `question-asked` session events with their
  content, so it learns what the agent asks. A permission is allowed **once**,
  with a message that says the extension allowed it — a standing "always
  allow" rule stays a click in the app. A form is answered with the values the
  service holds (the project directory and the plugin's pick for that session);
  every other field keeps its default, and a `page` is never answered but goes
  to the session instead. A request that settled meanwhile (answered in the
  app or on another device) comes back as a 404: the service logs that and
  moves on, it never retries. Only the project the extension was asked about is
  answered.
- The service declares `keepRunning` and maintains the caches on a 60 s timer
  instead of writing them from a read: `routing.json` is only written by the
  timer, by the router switch and right after a save. `GET /status` still
  stamps the plugin's host-detection map (the service's own evidence file).
- The Work Status section uses `requiresProject`, so it disappears instead of
  showing an empty "open a project" row; the Tier row is now a `select`
  control that writes the plugin option and reloads OpenCode, and the missing
  plugin is reported on the extension card through
  `createServiceHost().needsConfiguration` instead of a 300-character note row.
- New background entry and session action ("Model select pick"): the pick of
  the session it was run on, in a toast with Copy. Extension identity now sits
  beside `contributes` (`id`/`name`/`icon`); the duplicate
  `statusSection.title` is gone.
- `bun run check` runs `openchamber-guest-check`, and CI (`.github/workflows/lint-yaml.yml`)
  builds the extension, checks it, runs its tests and fails on a stale
  committed bundle.

### Fixed
- Release Watch stopped failing on `could not add label: 'release-watch' not
  found`: the job now creates the label itself before opening the issue. Its
  last-seen state is kept in the Actions cache instead of a commit — the cache
  path is gitignored, so the old `git add` never staged anything and every run
  re-detected the same releases.
- The usage provider always answered "no snapshot yet": it read
  `usage-limits.json` from `process.cwd()`, but the host spawns a service with
  the extension folder as its working directory. The service now remembers the
  project it was last asked about and reads that project's snapshot.
- OpenChamber Work Status section is host-rendered: the extension now
  declares `contributes.statusSection.source` (`/status`, 2 s poll) plus a
  local service (`contributes.service`), so OpenChamber draws the rows,
  bars and the router-sync control itself instead of mounting the status
  iframe (OpenChamber >= 2.6.1; `status/`, its bundle and the frame test
  are gone, extension 0.7.0). The source contract carries only
  `directory`/`locale`, so the section is project-scoped: it shows the
  newest pick in the project, not the live session's model/agent. The
  service keeps the routing sync (throttled to 30 s while visible), the Go
  usage bar and free-tier countdowns, and writes the host-detection session
  map (one entry per routed session, a synthetic `openchamber` key before
  the first turn); the `sessions` capability is dropped and the panel
  bundle is rebuilt against SDK 2.6.1.

### Fixed
- Go endpoint paths: Go models sharing a bare id with Zen (notably
  `gemini-4-argon`) resolved to the Zen path because the docs merge let
  Zen win and the `model-config.json` freshness check ignored
  `endpoint_paths`. Go models now prefer the Go docs endpoint, path
  changes trigger a config rewrite, and all `opencode-go/*` native
  paths carry the `/go` prefix per the Go endpoints table. Also fixed
  `minimax-m3`/`qwen3.8-max` tokens (`messages`) and paths per the table.
- Gemini dispatches through the proxy as chat (Console translates):
  the native Google route 404s from OpenCode (the catalog
  `generate-content` api key is unknown to the host, and virtual entry
  api/base overrides do not take effect on dispatch — verified live).
  The config maps `gemini-4-argon` to token `chat` on the engine OpenAI
  base instead of the native `/google` path; fallbacks updated to match.
- Google dispatch root keeps the `/v1beta` suffix and a live-catalog
  `package` that is a host provider id (`@opencode/ai/providers/...`)
  no longer wins over the AI SDK map (`api.package` must be
  `@ai-sdk/...` or the pick silently falls back to the default route) —
  defense in depth for native Google routing if the host gains
  `generate-content` support.

### Added
- Multi-provider model chain (F1–F4): a key-agnostic provider catalog
  (`data/provider-catalog.json`, `core/catalog.js`, `core/chain.js`) plus a
  shared selection chain used by both the GitHub Action and the plugin.
  The chain expands each task's ranked list into concrete `provider/model`
  candidates (free-then-paid or go-first per tier, by cost within a model,
  filtered by allowed providers, live enabled flags, Go spend/budgets, free
  latches, context window and requested media), with `nextCandidate` failover
  per session. The action exposes a new `model-chain` output; the plugin
  adds `live-catalog.js` (local `/api/model` inventory + usage snapshot +
  free latches) and tracks per-session tried refs so a failed pick moves to
  the next candidate on the armed retry. Maintenance now emits
  `task-types.<name>.ranked` and classifies every model (free, zen-paid,
  go-plan, external) without baking in any key-specific enabled/credit
  state, so a different Zen/Go key (or console-connected providers) still
  resolves correctly at runtime.
- Per-model usage and limit in the Work Status section: each Console
  budget's models get a `$spent / $limit` row with a progress bar (tone by
  consumed percent, reset in the tooltip), drawn from the plugin's
  `usage-limits.json` (`budgets[].models[]` from
  `GET /api/experimental/usage/limits`).
- Config changes apply without restart: saving plugin options in the
  settings panel asks the local service to `POST /api/location/reload` on
  the bundled OpenCode server (OpenCode >= 2.2.1); if the endpoint is
  unavailable the familiar "restart required" notice is shown instead.
- Canary usage provider: `provides: ["quota"]` + `contributes.quota` on
  the service, answering `usage.read` from the cached usage snapshot
  (OpenChamber >= 2.6.2 canary; `engines.openchamber: ">=2.6.2"`).
- `scripts/release-watch.js`: daily check of opencode, openchamber and
  `@openchamber/sdk` releases, reporting SDK/API/App addenda and storing
  last-seen versions in `.opencode/.modelselect-cache/release-watch.json`.

## [0.6.0] - 2026-10-28
### Added
- Model select engine reads the usage snapshot (`usage-limits.json`,
  from `GET /api/experimental/usage/limits` with a Zen fallback) when
  resolving `tier: auto`: a limited/spent Go window or spent live budget
  vetoes `go` (early soft-veto at 95% with hold-until-90% hysteresis),
  while a fresh snapshot lets the quota probe skip its fetch and every
  live Zen answer refreshes the display snapshot (budgets preserved).
  The free-quota latch stays supreme for the free side and both-sides-spent
  keeps `go` for the fail-soft retry; pinned tiers are never overridden.
  The probe cache is `resetsAt`-aware (negative holds clamp at 30 min).
  Status files record `goPercent`/`goLimited`/`budgetLimited` and the
  announce line appends `(go 92%, resets in 3h)` when known.
- Work Status section shows a Go monthly usage-status bar from the
  plugin's usage snapshot (width = consumed percent, tone by
  limited/thresholds, click for detail), hidden without usable data.
- Settings panel Models tab: usage-status bars instead of cost bars (Go
  rows show the consumed monthly window, free rows availability,
  excluded rows the blocking reason; cost stays as text), the task combo
  preselects the current session's task when known, media icons carry
  tooltips + click-to-toast descriptions, and all panel/status icons are
  themed SVGs (no emoji/glyphs).
- Settings panel for the OpenChamber extension (`Model select` rail icon):
  a Plugin tab editing the modelselect entry's `options` in the
  OpenChamber managed OpenCode config (tier, autoPreference, taskType,
  defaultTaskType, announce, host force, maxCost slider from 0 to No
  limit with catalog min/max tick labels, behavior switches, numeric and
  URL fields, agentTaskMap JSON, write-only token/jevToken), and an
  Extension tab for the router-sync switch plus `modelselect.json`.
  Saves are read-modify-write (unknown keys preserved, unparseable
  configs never clobbered); managed-config saves ask to reopen
  OpenChamber so its server reloads the plugin.
- Settings panel: new read-only Models tab previewing the per-task model
  chain in configuration use order (pick badge, grayed exclusions with
  reasons, cost-vs-limit bars), plus a drive-by fix — the panel and
  status catalog loaders now read the real `{ fetchedAt, config }`
  cache shape (`config['task-types']`) instead of a top-level table
  that never exists, so task-type selects and the slider bounds
  actually follow the catalog.
- Settings panel Models tab: task combo and eye toggle share one row;
  the eye button (👁/🙈) hides/shows the excluded models. Rows show the
  context window before the score plus top-right media icons, fed by new
  `context` + `modalities` catalog row keys enriched by maintenance
  (curated `config/model-capabilities.yaml` wins, models.dev fills gaps;
  unknown models surface in the coverage audit as `missing_capabilities`).
  When no chain row carries capability data, the Models tab shows how to
  refresh the stale plugin cache instead of silently hiding icons.
### Fixed
- Virtual routing now honors each model catalog's API base path instead of
  assuming it shares the provider's default OpenAI route. This fixes the
  Go Gemini 4 Argon 404 and routes Claude/Anthropic Messages models through
  their published `inference/anthropic/v1` endpoints.
- Settings panel: the shell renders once — later host `ready` snapshots
  no longer rebuild the panel, so mid-session updates can't yank the tab
  back to Plugin or wipe unsaved edits (reopen the panel to reload
  after switching projects).
- Settings panel: the Plugin tab commits its tab selection now, so it
  stays selectable after visiting the Extension tab; the plugin Save
  button is disabled until the form differs from the saved values
  (secret drafts count as a change and clear on save); the "Add to
  managed config" button disappears once the entry exists and cannot
  duplicate it.
- Settings panel: the post-save notice is now an explicit "restart
  required" warning (quit and reopen OpenChamber). Verified against SDK
  2.5.2 that no extension-side reload exists — no server/config reload
  call, and `request`/`serviceRequest` cannot reach OpenChamber's
  internal config-reload route — so a confirm-then-reload flow is not
  possible and the manual reopen stands.
- Unroutable models no longer ranked: maintenance excludes `systemone`
  refinement models (`jev-1.13`, `jev-1.13-free`) and endpoint-less ids
  (`omen-alpha`) from every task's `go_ranked`/`free_ranked` chains (45
  rows), mirroring the plugin's refine filter including the fallback
  table (so `qwen3.7-max` stays). This also closes the hole where the
  GitHub Action's budget walk — which has no refine step — could output
  an undispatchable model, and the Models tab stops listing jev for
  tasks it cannot serve.
- LiveBench 2.0 (v2) as the primary benchmark source: the maintenance run
  now discovers v2 releases from the livebench.ai JS bundle
  (`_e=["20261014"]`, YYYYMMDD ids) and fetches
  `https://livebench.ai/data/<release>/table.csv` — the 7-suite v2 format
  (`long_agentic`, `reasoning`, `coding`, `browser`, `data_analysis`,
  `research`, `design`, `overall` computed as their mean). The v1 snapshot
  chain keeps running alongside it, so models absent from v2 (23 OpenCode
  ids, 17 Zen + 6 Go) retain their historical scores: v2 entries overwrite
  v1 on conflict, v1-only models are kept. `data/livebench.json` records
  both (`_snapshot_date`/`_source` = v2, `_v1_snapshot_date`/`_v1_source` =
  the v1 fallback), the README header reports the split
  (e.g. "362 models scored (49 v2, 313 v1-only)"), and the score
  reference's Source column distinguishes `✅ LiveBench v2` from
  `✅ LiveBench`.
- Thinking-level selection on the virtual models:
  `modelselect/auto-free-first` and `modelselect/auto-go-first` register
  the six config think levels (`default`, `minimal`, `low`, `medium`,
  `high`, `xhigh`) as picker variants. Every routed turn syncs the
  task's `think` hint onto the virtual entry
  (`settings.reasoningEffort` + `body.reasoning_effort`, same
  wanted-state pattern as the protocol `api` patch), so the task hint
  is the dispatch default; a manually picked variant on the session ref
  wins because the host merges the variant overlay over the model-level
  values at dispatch time (picking `default` maps to no overlay, i.e.
  back to the task hint). Effort fields ride the body untouched through
  the `http.request` rewrite and the proxy (both only touch
  `body.model`), and `suggestOnly` never patches the catalog. The
  status file records both (`think` = task default, `variant` = manual
  override); the Work Status view shows the effective level with the
  task default beside a manual override (e.g. `Low (manual, task High)`).
### Changed
- Task types carry a LiveBench v2 subscore mapping:
  `config/task-types.yaml` gains `priority_v2` and
  `relevant_subscores_v2` beside the v1 `priority`/`relevant_subscores`
  (e.g. `ui-design` is `vision` on v1 data, `design` on v2; `web-search`
  and `plan` gain the v2 `research`/`long_agentic` suites, `ui-testing`
  gains `browser`). The scorer picks the pair per model through
  `_model_priority` — v2 models rank on `priority_v2`, v1-only models on
  the unchanged `priority` — so task types whose v1 subscore has no v2
  equivalent (`instruction_following`, `speed`) keep their old behaviour
  and fall back to static scores. `data/task-types.json` is unaffected
  (it still publishes only label/description/jev_criteria/agent).
- Single virtual provider: the dual `opencode/auto` + `opencode-go/auto`
  anchors are replaced by one plugin-owned `modelselect` provider with
  two models — `modelselect/auto-free-first` (pins free-first) and
  `modelselect/auto-go-first` (pins go-first). The provider points at a
  localhost proxy started by the plugin (`plugin/src/proxy.js`), which
  forwards each request to the real Zen/Go base with the resolved pick
  stamped in `x-modelselect-*` headers + body per attempt. Sessions stay
  virtual for life (no `switchModel`, no anchor hops, no leaving virtual
  mode); free-exhaustion arms the forced retry without moving the
  session, and the retry re-resolves with the fresh latch preferring go.
### Fixed
- Per-model Google routes (`.../google/v1beta/models/<id>`) now dispatch
  natively instead of being filtered out: the maintenance script maps
  them to a new `google` endpoint token (`data/model-config.json` gains
  `gemini-4-argon-contributor: google`), the plugin points the virtual
  entry's catalog `api` at `@ai-sdk/google` (live-catalog package wins
  when present) and overrides `settings.baseURL` to the provider's
  Google root derived from the live upstream base
  (`.../inference[/go]/google` — the driver appends its own
  `v1beta/models/<api.id>` path, so the top-scored `gemini-4-argon`
  pick works on virtual sessions again instead of refining away). The
  override is dropped when the session leaves a google pick. Verified
  against the OpenCode binary's route allowlist (`@ai-sdk/google`).
- Bare `Provider request failed with HTTP 404` hard-failing virtual turns
  with no recovery: the warming/title/generation failure on
  `ses_e96f0168affe1zz76NObqvP7Wh` (and siblings) was the same wrong-route
  failure as `ModelProtocolUnsupported` but without the wording — the pick
  (`gemini-4-argon-contributor`, top `go_ranked` in plan/review rows) has
  no entry in the config `endpoints` map (per-model Google route), so the
  virtual entry inherited the chat default and Zen 404d the dispatch.
  `resolveModel` now filters same-tier ranked candidates to
  proxy-routable endpoints (`chat`/`responses`/`messages`) before
  dispatch, the 404-with-model-context shape counts as a protocol
  mismatch (re-sync + one fail-soft retry, never latched), and the retry
  re-resolve runs the same filter so it lands on a dispatchable model.
  Unmapped `systemone` picks and the endpoint-less `omen-alpha` are
  filtered the same way; an explicit `fallbackModel` is never filtered.
- Virtual turns ignoring requested media: prompt attachments and non-text
  message parts (image/pdf/audio/video) never reached `resolveModel`, so
  a pdf/image turn could route to a text-only pick and fail on the wire
  while the virtual entry statically advertised `image`. Media is now
  detected per turn, the resolver prefers the best-ranked model whose
  live-catalog `capabilities.input` serves every requested modality
  (unknown capabilities are fail-open), the virtual entry's
  `capabilities` sync to the live pick each turn, and the status file
  records the turn's `media`.
- The virtual models now carry the real pick's wire `compatibility`
  (`plugin/src/v2.js`, patched per turn next to `api`): the request
  serializer derives "must every replayed assistant message repeat its
  reasoning field" from the request model's `compatibility`, provider, base
  URL or id (`deepseek`), and a virtual pick hid all four (`auto-free-first`
  / `modelselect` / the localhost proxy). A history turn that stored no
  reasoning part then replayed without `reasoning_content` and the thinking
  upstream rejected the whole request with "The `reasoning_content` in the
  thinking mode must be passed back to the API" — typically after per-turn
  routing moved the session from a non-thinking pick (longcat) to a deepseek
  thinking one. The real catalog entry's object is copied verbatim (also
  fixing `maxTokensField`, which the proxy base URL otherwise hid), with the
  host's id/provider/baseURL rule as fallback when the entry describes
  none; the field is cleared again when the next pick needs no such
  compatibility.
- Backup benchmark recording scores for models that never answered: the
  maintenance run benchmarks unscored free models against the Zen endpoint,
  but a battery that errored on every task (expired key, 403, outage) was
  still written to `data/benchmark_scores.json` as a real score (all-zero
  coding/reasoning/instruction-following plus the vision floor — `beam-free`
  and `nemotron-3.5-super-vl-free` both landed at 1.2). A model run with
  zero answered tasks now records nothing and drops any stale entry; a
  cached reference that answered nothing is dropped together with every
  score derived against it, so those models revert to `missing` and are
  re-benchmarked once the endpoint answers again. The benchmark also no
  longer runs twice for an id listed in both the free and Go catalogs
  (`detect_coverage_issues` now unions the two catalogs), and the score
  reference table's Source column names the backup benchmark (`🧪 Benchmark`)
  instead of falling through to `❌ Missing` for a model that carries a
  benchmark score.
- `ModelProtocolUnsupported` ("Model does not support this protocol")
  still hard-failing virtual turns after the `api` re-sync retry: the
  re-pointed catalog entry does not move an already-pinned session route,
  so the retried dispatch went out on chat/completions again and the turn
  died (reproduced live on host v2.0.23 with a `review` free pick —
  `muse-spark-1.3-contributor-free` is `/responses`-only — while a direct
  session on the same model succeeds). The `retry` hook now fails soft:
  on a virtual-session protocol mismatch it persists the resolved real
  pick via `switchModel` (best-effort; a host without it keeps the plain
  re-synced retry) so the retried attempt resolves its route against the
  real provider's native handling, then retries once. The session leaves
  virtual mode (later turns are hands-off) and the status file records
  the landing (`source` gains `+protocol-failsoft`); still never latched
  as exhaustion, still one shot per session, still skipped in
  `suggestOnly`.
- `ModelProtocolUnsupported` ("Model does not support this protocol")
  hard-failing virtual turns: the virtual entry's catalog `api` could miss
  the pick's protocol — a 24h config cache written before the `endpoints`
  map existed, or a first-turn/title-first race where the re-materialize
  landed after the runner resolved its route — and the error had no
  recovery path. `resolveModel` now falls back to a built-in protocol map
  for known non-chat models when the loaded config carries no entry, and
  the `retry` hook re-syncs the virtual `api` to the pick's protocol and
  retries once on `ModelProtocolUnsupported` (virtual sessions only, never
  latched as exhaustion, one shot per session so it cannot loop).
- Virtual `opencode/auto` sessions failed with `ModelProtocolUnsupported`
  ("Model does not support this protocol") whenever the pick lived on a
  non-chat Zen endpoint — e.g. `muse-spark-1.3-contributor-free`, the top
  free pick for six task types, is `/responses`-only. Dispatch inherited
  the provider default chat/completions route because the virtual entry
  carries no per-model `api`. The maintenance script now parses the docs
  endpoint table into a top-level `endpoints` map in
  `data/model-config.json` (bare model id → `responses`/`messages`/`chat`
  token, with the pricing-style variant fallback), `resolveModel` returns
  the token, and the plugin points the virtual entry's catalog `api` at
  the matching AI SDK package per turn — URL, body shape and stream
  decoder move together (a raw request-URL rewrite in the overlay would
  have broken response decoding). The overlay's `body.model` swap stays
  as the fallback.
### Changed
- The maintenance workflow acts directly on model coverage issues instead of
  waiting for issue checkboxes: when the audit detects stale fallback
  entries, missing scores or vision mismatches it opens a fresh report
  issue (assigned to the repo owner) and in the same run runs OpenCode to
  research the scores and open the "Fix model coverage issues" PR
  (assigned to the repo owner, always superseding any open automation PR).
  The `handle-checkbox-task` job and the `issues`/`issue_comment` triggers
  are gone; the report issue no longer carries checkboxes. Also fixes the
  superseded-PR/assignee loops, which never ran because `gh --jq -r '…'`
  is invalid gh syntax (`--jq` swallowed `-r`), and the issue-number
  output, which received the `gh issue create` URL instead of the number.
  The report+fix chain runs for `schedule`/`workflow_dispatch` only —
  `opencode github run` rejects `push` events, so push runs stay workflow
  self-tests.
- The on/off/auto modes are gone — the virtual `opencode/auto` model is
  the routing switch now: the plugin routes ONLY sessions whose model is
  that ref (announce, status, overlay, free-exhaustion retry); any other
  model is the user's hands-off choice. The global `mode.json` and the
  external `~/.config/openchamber/modelselect.json` `mode` key are no
  longer read. A new per-project `routing-sync.json` (`{"sync":true}`,
  default ON) gates the per-turn `~/.config/openchamber/routing.json`
  refresh via the `/modelselect sync on|off` command; free-exhaustion
  latches + refreshes routing always (while sync is on) but only arms the
  forced retry for virtual sessions. The Work Status view's On/Off/Auto
  tabs became a two-state "Auto-update router" toggle, and the pick grid
  is shown only for auto-ish sessions (empty/unset model = OpenChamber
  auto, or `opencode/auto`); other sessions show the live Model + Agent
  only.
- Mode `auto` no longer depends on OpenChamber: the plugin resolves and
  routes the pick itself in `auto` (identical to `on` — announce, status,
  persistence), instead of syncing `routing.json` and handing off to
  OpenChamber's Jev router. The best-effort `routing.json` sync still
  runs in every mode so an installed OpenChamber follows along; without
  `~/.config/openchamber` it stays a silent no-op. Only `off` skips
  routing now, and free-tier failures flip sessions in `auto` too. The
  Work Status view mirrors this: `auto` shows the full pick grid (only
  `off` hides it) and its mode hint reads `plugin routes (auto)`.
- The virtual model `opencode/auto` is registered in EVERY host
  (previously standalone-only), so the "routes every turn" pick is always
  visible in the model picker; host detection now only feeds the
  `/modelselect` status line.
- The free-tier soft-error latch is PER MODEL
  (`free-quota.json` v2:
  `{version: 2, models: {"<provider/id>": {at, until, kind, …}}}`): an
  exhausted free model only suspends itself — sibling free models keep
  routing free. `resolveModel`, the `routing.json` sync and the Work
  Status countdown (one row per freshly latched model, labelled with the
  suspended model) all follow the entry for the model at hand. Legacy v1
  files still read (a model-less entry remains a global latch over every
  free model).
- The pure decision logic moved into a shared canonical core (`core/`:
  `model-ref`, `free-quota`, `probe`, `budget`, `lookup`, `routing`),
  vendored byte-identical into `github-action/src/shared/core/` and
  `plugin/src/shared/core/` by `scripts/build-core.js` (mise tasks
  `build-core` / `build-core-check`). Each runtime stays self-contained
  (no cross-runtime imports at runtime; `plugin/src/shared/routing.js`
  is now a shim, the Action `require`s its probe/budget helpers, and the
  Work Status bundle imports `core/routing.js` at build time). Drift
  between `core/` and the vendored copies fails CI and the plugin test
  suite (`build-core --check`).

### Added
- Plugin `maxCost` option (alias `max-cost`) is now wired into
  `resolveModel`: an over-budget pick is swapped for the best-scoring
  `<tier>_ranked` model within budget, mirroring the action's `max-cost`
  input; when nothing fits the turn uses `fallbackModel` or keeps the
  current model with a logged error. Invalid values (negative,
  non-numeric) fail option normalization.

### Fixed
- Plugin `historyChars: 0` now keeps no history instead of the full
  prompt (`truncate` treated `max <= 0` as "no limit").
- A Jev answer without a `confidence` number no longer bypasses
  `jevThreshold`: it fails open to the heuristic (`kept:lowconf`).
- A failed model-config cache write (read-only dir, full disk) no longer
  discards a successfully fetched remote config.

## [0.4.0]
### Added
- External modelselect config (`~/.config/openchamber/modelselect.json`,
  user-editable): `{ "mode", "autoSmallModel", "autoWalkthroughModel",
  "smallModelTask" ("small-model"), "walkthroughModelTask" ("review") }`.
  The default mode is now `auto` (was `on`): a missing/invalid
  per-project `mode.json` falls back to the external `mode`, else
  `auto`. When `autoSmallModel` is on, the routing sync writes the
  resolved small-task model into OpenChamber's `settings.json` +
  `preferences.json` as `smallModelOverride` (with
  `smallModelUseDefault: false`); when `autoWalkthroughModel` is on it
  writes the resolved walkthrough-task model as
  `walkthroughModelOverride` (Settings → Sessions → Changes
  Walkthrough Model — the per-panel Walkthrough model picker defaults
  to the small model). Both follow the same go/free preference and
  active free-tier latch window as the routing categories, write only on
  diff, and stay silent on failure. The Work Status extension declares the
  three new paths (`modelselect.json`, `settings.json`,
  `preferences.json`) in its `filesystem` allowlist
- Virtual model `opencode/auto` (standalone hosts only): an `auto`
  entry appended to the real `opencode` provider's inventory (existing
  models preserved, never duplicated) through `ctx.provider.transform`
  when the host resolves standalone; selecting it routes every turn like
  mode `on` but never calls `switchModel`, so the session stays virtual
  and keeps re-routing — `mode.json` is bypassed, and free-tier
  exhaustion only arms the retry (re-pointing the retry event at the
  `go` model in place) instead of flipping the session. Title/compaction/
  generate requests follow the session's last resolved pick (resolving
  one on the spot when no primary has run yet). Dispatch itself goes
  through an `http.request` body overlay per attempt (mutating
  `event.model` is cosmetic — dispatch reads the persisted session
  model), which also re-resolves under a fresh exhaustion latch. It must
  live on the real driver — a standalone fake provider can never serve
  turns (dispatch stays pinned to the session model; proven by live smoke
  test). Cross-provider picks persist instead of overlaying (same
  pinning) — the session then leaves virtual mode. Under
  OpenChamber nothing is registered
- `/modelselect` chat command: with no argument it reports the global
  mode, the host + source for the session and its pick (virtual or
  persisted) via a synthetic message (steered-prompt fallback);
  `on|off|auto` writes `mode.json`. The command word is optional
  (`modelselect off` behaves like `off`)
- Host detection (`plugin/src/shared/host.js`) + session map: the
  plugin resolves OpenChamber vs standalone from the new `openchamber`
  option (`auto` default, `on`/`off` force, `open-chamber` alias) → the
  `MODELSELECT_OPENCHAMBER` env → the session map
  `.opencode/.modelselect-cache/openchamber-sessions.json`
  (`{version:1, sessions:{<sessionID>: lastSeenEpochMs}}`, fresh ≤ 30d
  entries only) → standalone; the startup log and `/modelselect` report
  the outcome. The Work Status extension is the map's sole writer (touch
  throttled to 60s per entry, 30d age prune, deleted/archived prune from
  ready `onSessions` snapshots — new `sessions` capability, extension
  0.1.4), which keeps OpenChamber detectable for sessions driven from
  the mobile app (extensions never load there, but the same
  server/project records the activity)
- Work Status shows **Agent** and **Think**: the Agent row comes from the
  live session snapshot, Think from the new `think` field in the plugin
  status file (shown capitalized, e.g. `High`). `config/task-types.yaml`
  gains a per-type `think`
  (default|minimal|low|medium|high|xhigh) reasoning-effort hint;
  `generate_model_config` publishes it into `data/model-config.json`
  (`task-types.<name>.think`), `resolveModel` returns it per pick, and
  `writeStatus` normalizes it into the status schema
  (default|minimal|low|medium|high|xhigh|null) — v1 `statusFields` and the
  v2 context hook both pass it through, with tests and a committed
  `data/model-config.json` hand-injection matching the generator output
- Mode-dependent Work Status fields: in `auto`/`off` the status file is
  stale by design (never rewritten outside `on`), so the panel now hides
  the whole pick grid (Task, Tier, Jev, Source, Think + all badges) and
  shows only the live session Model + Agent plus the mode hint. `on`
  keeps the full grid: Task, Agent, Tier, Model, Think, Jev, Source +
  badges
- Free-tier fail-soft (v2): Zen publishes no free-quota endpoint
  (anomalyco/opencode#18648), so exhaustion is detected from the real
  failed request — no dummy probe. The `http.response`/`retry` hooks
  classify free-side 402/429 (plus quota body fingerprints, mirroring
  the action's free probe) and register a latch in
  `.opencode/.modelselect-cache/free-quota.json`: while fresh, routing
  sync writes the `go` side of OpenChamber's `routing.json` (whatever
  `autoPreference` says) and `resolveModel` picks `go` (also for a
  pinned `tier: free` with a token). Spent quota uses a 12h window;
  transient rate limiting, including “Rate limit exceeded. Please try
  again later.”, uses a 1h window. The failing session flips to its
  task's go model with exactly one forced retry so the turn resumes on
  the paid alternative; each window never extends and expires after its
  first detection, then a new failure checks again. `off`/`auto`
  and `suggestOnly` still latch + resync routing but never switch. The
  Work Status view shows a `free exhausted` badge (new `freeExhausted`
  status field)

### Changed
- Plugin startup log now reports host detection and the virtual model:
  `loaded (tier=… host=<host>/<source> virtual=on|off …)` (was
  `loaded (tier=…)`)
- Plugin mode `auto` (v2 only) changed meaning: before every turn the
  plugin syncs OpenChamber's `~/.config/openchamber/routing.json` from the
  model/task caches and then acts like `off` — no task resolve, no
  announce, no status write, no model mutation — so OpenChamber's Jev
  routing owns the pick. The sync core moved out of the status bundle
  into a shared dependency-free module (`plugin/src/shared/routing.js`)
  with an fs adapter for the plugin and a host adapter for the Work
  Status bundle, which also syncs on refresh as a fallback; the panel's
  mode hint now reads `routing synced, plugin off`. v1 keeps the old
  route-until-you-switch behavior.
- Reorganized the repo around components: the select-model action now
  lives in `github-action/` with its own README (`github-action/README.md`
  holds the full inputs/outputs/probing reference); the root `action.yml`
  stays as a thin shim so `uses: dianlight/opencode-modelselect-action@v1`
  keeps working, and the root README is a general overview linking the
  three component READMEs (`github-action/`, `plugin/`,
  `openchamber-modelselect/`)
- Fixed duplicate rows in the README score table: models listed in both
  the Zen free catalog and the Go catalog (`longcat-2.5-preview-free`,
  `space-bunny-free`) appeared twice; `generate_score_reference_table`
  now dedupes with the Free tier winning, plus a regression test
- `longcat-2.5-preview-free` fallback `vision` 30→40: image input is
  confirmed by the vendor changelog and the OpenCode catalog (Inputs
  Text and Image), so the score follows the bimodal convention (~40+
  multimodal baseline, conservative — no vision benchmark published yet)
- The maintenance issue's score-research tasks now tell the agent to use
  an explicit Secondary Source Protocol instead of an open-ended web
  search: BenchLM → Artificial Analysis → Hugging Face eval-results,
  correct only when ≥2 independent sources agree, keep everything on the
  LiveBench 0–100 scale (never copy raw Terminal-Bench/SWE-bench/GPQA
  numbers 1:1), and score `vision` bimodally (5.0 text-only vs ~40+
  with a vision encoder)

### Removed
- v1 plugin entry (OpenCode 1.x): `src/v1.js` (`server()`), the
  `package.json` `main` wiring it relied on, its docs and its tests are
  gone — the package is OpenCode v2-only (`main` → `./index.js` →
  `src/v2.js`)

### Fixed
- Work Status indicator colors now use the text-safe theme tokens
  (`--success-text`/`--error-text`/`--warning-text` with the `--oc-*`
  aliases, same fallback pattern as the other panels) instead of the
  saturated `--status-success`/`--status-error`/`--status-warning`
  badges, which were unreadable against the panel background; the
  `.ms-error` fix-hint rule got the same treatment, and the muted
  `go-unknown` token stays as-is
- Corrected fallback `vision` scores in `config/model-scores.yaml` that
  claimed a vision encoder for text-only models (Hugging Face tags +
  Artificial Analysis page agree): `mimo-v2.5-pro` 55→5, `longcat-2.0`
  40→5, `laguna-s-2.1-free` 40→5, `ling-3.0-flash-free` 40→5. Also
  `longcat-2.0` instruction_following 85→90 and reasoning 85→89
  (publisher figures, dual-corroborated), `laguna-s-2.1-free` coding
  52→59 (SWE-bench Pro 59.4, three sources), and the stale AA Index
  comment on `longcat-2.0` (34→19)
- Daily maintenance now auto-verifies fallback `vision` scores against
  two secondary sources (HF model tags + AA model page, both must agree
  to flag) and surfaces mismatches as `fallback_mismatch` in
  `data/coverage_issues.json` and the maintenance issue, so the
  verification repeats every run instead of being a one-off
- OpenChamber routing sync no longer disables every category when the
  plugin's `task-types-cache.json` predates `jev_criteria` (a stale cache
  marks no type as routable, so each stored id looked stale and the sync
  wrote a routing.json with all built-ins off and none of the task-type
  categories). A payload with no criteria anywhere, or one that yields no
  category, is now skipped entirely and `routing.json` is left untouched
  until the plugin refreshes its cache
- Plugin `task-types-cache.json` is now schema-versioned (`v: 2` for the
  `jev_criteria` + `agent` shape): a cache written by older plugin code is
  rejected and refetched immediately instead of being trusted until the
  24h `configRefreshMinutes` TTL expires — trusting it left the
  OpenChamber sync with nothing routable
- Free-tier failover no longer re-selects the exhausted tier: `entry.go`
  is often itself a free model by the free-first policy, so while the
  free-quota latch is fresh the routing sync, `resolveModel`, the session
  flip and the virtual retry re-point now prefer the first paid
  (`non-free`) row of `go_ranked` (best-to-worst). Entries with no paid
  alternative keep the stored value instead of writing a free model

### Added
- Plugin session continuation: zero-signal turns (short acks like `do it`,
  `sì, procedi`, or answers after an assistant question — any language or
  length) now inherit the previous substantive turn's task instead of
  falling to `generic`. Score decides, the IT+EN ack match is only a second
  opinion; Jev sees `Previous: … / Current: …` context (+ last assistant
  snippet on v2). New `continuation` (default true) and `historyChars`
  (default 2000) options, v1 + v2, with tests
- Remote task-type list for the plugin's Jev refinement (option B): the
  maintenance run publishes `config/task-types.yaml` to
  `data/task-types.json`, and the plugin fetches it with its own parallel
  cache (`task-types-cache.json`, same `configRefreshMinutes` cadence, new
  `taskTypesUrl` option) to build the Jev `choice` criteria and validate
  answers — no more hardcoded type map in the Jev path (static list kept
  as offline fallback only). Only fetched when `jevModel` is set
- New `plugin/` dual-entry package auto-selecting the OpenCode model from
  project signals, prompt text and agent tag (v1 `server()` via `chat.message`
  in-place routing with per-session stickiness; v2 `{ id, setup }` via
  `prompt` + `context` hooks with in-place `Model.Ref` mutation and
  `switchModel` persistence). Shared heuristics (prompt 50 / files 25 / repo
  15 / agent 10, `small-model` fast-path, manual `taskType` override) and
  tier `go`/`free`/`auto` resolution reuse the central `model-config.json`,
  cached locally with `configRefreshMinutes` (default 1440 = 24h, 0 = always
  refetch). Zero dependencies, Node >= 20
- New `release-plugin` workflow publishing `plugin/` to npm as
  `opencode-modelselect-plugin` on `plugin-v*` tags (version must match
  `plugin/package.json`; requires a `NPM_TOKEN` secret), with tarball
  attached to the GitHub Release and dry-run on manual dispatch
- Plugin install docs (npm + local, v1 `plugin` tuple form vs v2 `plugins`
  object form) in the root README and `plugin/README.md`; fixed the stale
  repo intro line
- New `small-model` task type (Small Model: lightweight utility tasks —
  commit messages, session titles/renames, summaries; `instruction_following`
  priority with `speed` as secondary signal) in `config/task-types.yaml`,
  with fallback defaults, score-reference badge, README/action docs, and a
  recomputed `data/model-config.json` entry (free-first cheap-Go policy)
- New `mechanical-engineer` task type (Mechanical Engineer: calculations,
  CAD, thermodynamics, materials; `reasoning` priority) in
  `config/task-types.yaml`, with fallback defaults, score-reference badge,
  README/action docs, and a seeded `data/model-config.json` entry (next
  maintenance run recomputes it from LiveBench)
### Changed
- `opencode-maintenance` workflow now runs daily (`0 0 * * *`) instead of
  every 7 days
- Checkbox-handler Select model step now uses `tier: auto` (with
  `opencode-token` for live quota probing) and `task-type: generic`, fitting
  its research + small-config-edit workload instead of hardcoded `go`/`code`
### Fixed
- The plugin no longer needs `OPENCODE_API_KEY` in its environment: when the
  option and the env var are both empty it reads the `opencode` (Zen) key,
  then `opencode-go`, from OpenCode's auth store
  (`OPENCODE_AUTH_JSON`, else `<XDG_DATA_HOME|~/.local/share>/opencode/auth.json`
  — the file `/connect` writes). GUI hosts that spawn their own OpenCode
  server, OpenChamber in particular, never inherit the shell env, so tier
  `auto` silently degraded to `free` and Jev reported `kept:no-token` there.
  The same chain now backs the Jev call, so `jevToken` is optional as well;
  with `verbose: true` the startup log names the source
  (`token-source=auth.json:opencode`) and a keyless run logs one hint per
  process. Missing file, bad JSON or an OAuth-only entry still means no
  token, so behavior is unchanged without a key. The key is never logged or
  written to the status file
- Work Status section (`openchamber-modelselect`) renders again: the view
  referenced a `connectHost` global that does not exist in the extension
  sandbox, so the bridge was permanently null and the panel always showed
  "extension host bridge unavailable". The view is now ESM importing
  `connectHost` from `@openchamber/sdk` (pinned 2.0.2) bundled to a
  committed IIFE via `openchamber-guest-bundle`. Same fix pass corrects
  three latent read bugs that surfaced once the bridge existed:
  `readFile` resolves `{ content }` (was parsed as a raw string),
  `stat` resolves `{ kind: 'missing' }` instead of rejecting (existence is
  now read off `kind`), and `setHeight`/`storage.set` promises are no
  longer left unhandled. The installed-check also covers the OpenChamber
  managed config (`~/.config/openchamber/opencode.managed.json`, added to
  `contributes.filesystem` — re-grant file access on update). New frame
  smoke test (`openchamber-modelselect/test/`, fake guest frame speaking
  the SDK wire protocol) asserts `hello`, the per-session pick, the mode
  switch write, and the fix hint

## [0.3.0]
### Fixed
- `tier: auto` now honors `auto-preference`: the free probe strips the
  `opencode/` engine prefix before calling Zen (prefixed names answer 401
  "not supported" even for valid keys) and probes the chat and responses
  endpoints in parallel (new `probe-responses-url` input, derived from
  `probe-url` by default) since free models live on either per the Zen docs
  endpoint table. A 400 session gate (`MissingSessionID` / "only be used in
  OpenCode") counts as selectable — the key is accepted and free serves the
  downstream OpenCode step — so `free-first` picks free even while Go quota
  remains. A 401 from one tier falls back to the other; the step fails as
  invalid token only when both tiers reject auth
- v2 plugin prompt hook now reads `event.prompt.text`
  (`PromptInput.Prompt = { text, files?, agents?, skills? }`) instead of the
  legacy string/`parts` forms, so task inference, file/agent signals and the
  chat-visible announce line fire again (old shapes kept as fallback). The
  agent tag comes from prompt mentions (the hook event has no `agent`
  field), announce edit failures log instead of vanishing silently, and
  setup logs once so loading is verifiable
### Removed
- No-op file-sync job, keep deprecated-workflow cleanup
### Changed
- `tier` input is now dynamic when omitted (was `go`): `auto` when a token
  (`opencode-token` or `OPENCODE_API_KEY`) is available, else `free`
- README Inputs table now lists Description before Default

### Added
- README badges (release, last commit, issues, pull requests, license),
  Sponsor section (copied from `dianlight/srat`, incl. OpenCode Go referral),
  and License section
- README Task types cross-links from the `task-type` input, requirements, and
  How it works; LiveBench Score Reference now explains the Value column
  (Overall ÷ Blended $/1M) and what a missing `—` means (Free $0 cost or
  unknown pricing)

## [0.2.0]
### Removed
- Workflow Model Audit: models are resolved dynamically at runtime from the
  central `data/model-config.json` (committed directly each run), so the
  per-workflow audit table, the issue's suboptimal-configurations section,
  the workflow scanner (`scan_workflows`, `classify_task_type`,
  `classify_model_status`), `data/workflow_scan.json`,
  `config/workflow-task-map.yaml`, and the `signals` keys in
  `config/task-types.yaml` are gone; the maintenance issue now only covers
  model coverage (`config/model-scores.yaml` PRs)

### Added
- Model Audit issue: new "Correct the model coverage issues" checkbox that opens
  a PR scoped to `config/model-scores.yaml` only (removes stale fallback entries
  now on LiveBench, adds scores for models missing data)
- Test coverage: new `test/coverage-extra.test.js` (36 tests, JS at 99% lines
  via `npm run coverage`) and `tests/test_maintenance.py` (52 offline unit
  tests for the maintenance script via `mise run test-python`); CI lints
  `tests/` and runs the Python suite

### Changed
- Model evaluation now uses a blended in/out token-cost selector: each tier
  picks the cheapest blended $/1M cost among models within the free-first
  threshold of the top LiveBench score (weights from `cost_blend` in
  `config/task-types.yaml`, default 75% in / 25% out; unknown costs sort last)
- Rename the project and repository to Opencode Modelselect
  (`dianlight/opencode-modelselect-action`): update `action.yml` name,
  `config-url` default, README, workflows, `package.json`, and User-Agent

### Added
- New select-model GitHub Action (`action.yml` + `src/index.js`, Node 24, zero
  dependencies): preselect the OpenCode model for a `task-type` + `tier`
  (`go`/`free`) step before the OpenCode step, reading the live central
  `data/model-config.json`. Fails hard when the config is unreachable or the
  task-type has no entry (optional `fallback-model` escape hatch). Downstream
  usage: `dianlight/opencode-modelselect-action@<tag>` with `task-type`/`tier` inputs,
  then `model: ${{ steps.resolve.outputs.model }}` in the OpenCode step
- Key the central `data/model-config.json` by task-type only
  (`task-types.<name>.{go,free}`) for all 11 task types, so any downstream
  workflow can preselect a model without workflow/job coupling
- sync-actions now opens (or updates) a `repo-sync/cleanup-deprecated-opencode-workflows`
  PR in each target repo deleting the six deprecated no-op workflows (`opencode.yml`,
  `opencode-triage*.yaml`, `opencode-implement.yaml`, `opencode-review.yaml`)
- Fetch Zen model prices from the Zen docs pricing page during maintenance and
  store them per model in `data/zen_models.json`; treat models published as
  "Free" (e.g. `big-pickle`, which has no `-free` suffix) as usable free models
- Surface in/out token costs ($/1M) in the README recommendation/audit cells
  and the score reference table (new In/Out/Blended/Value columns), include
  `input_cost`/`output_cost`/`blended_cost` in `benchmark_results.json` and
  `audit_results.json`, and report paid models with unknown pricing under
  `coverage_issues.json` `missing_prices` (warn-only)
- New select-model `max-cost` input (blended $/1M budget cap): an over-budget
  pick is replaced by the best-scoring ranked model within budget from the new
  per-task-type `go_ranked`/`free_ranked` lists (best-to-worst with scores and
  costs) in `data/model-config.json`; the step fails when nothing fits unless
  `fallback-model` is given. New `model-cost` output reports the resolved
  model's blended $/1M
- New select-model `tier: auto` mode: probes live quota with `opencode-token`
  (or `OPENCODE_API_KEY`) via a tiny free-model request plus `GET
  /zen/go/v1/usage` for the Go plan windows. `auto-preference`
  (`free-first`/`go-first`) sets the order, `max-wait-seconds` /
  `poll-interval-seconds` poll until quota frees up instead of failing fast.
  New `tier-selected` output reports the tier actually used

### Removed
- Delete the 6-process pipeline workflows (`opencode-pr-review.yml`,
  `opencode-pr-comment.yml`, `opencode-issue-handler.yml`; `opencode-implement.yaml`
  was already gone): drop their entries from `.github/sync.yml` and
  `config/workflow-task-map.yaml`, replace `WORKFLOWS.md` with a deprecation
  pointer, and extend the sync-actions cleanup job to open downstream removal PRs
- Delete `.github/scripts/resolve-model.sh`; model resolution now lives in the
  select-model action. All active workflows use it (`uses: ./` here,
  `dianlight/opencode-modelselect-action@<tag>` downstream) and it is dropped from
  `.github/sync.yml` since model selection needs no file sync
- Drop the per-workflow `fix-suboptimal-configs` checkbox flow from maintenance
  issues: workflows no longer pin models, so `apply-model-config` is the only
  model fix path
- Drop the six deprecated no-op workflow entries from `.github/sync.yml` and delete
  the local stub files; deletion in target repos is now handled by the sync-actions cleanup PR job
- Drop the **alt models** concept and its token-multiplier-driven second
  checkbox from maintenance issues, and remove `token_multipliers` from
  `config/model-scores.yaml`; the maintenance issue now offers only the single
  "Apply the proposed model config update" checkbox
- Remove the last `/oc` / `/ocf` slash-command remains: delete
  `.github/scripts/auth.sh` (command parser, the only file still synced
  downstream — `.github/sync.yml` now carries an empty file list), `RUNBOOK.md`,
  and `.github/workflows/WORKFLOWS.md`; drop the dead conditional-model
  expression parser from `scripts/opencode_maintenance.py` (all steps resolve
  via the select-model action now, audit shows the free model as `free` instead
  of `/ocf`); reword `action.yml`, `README.md`, `AGENTS.md`, and the maintenance
  workflow to `go`/`free` tiers with no slash-command references; extend the
  sync-actions cleanup job to delete `auth.sh` downstream as well

### Fixed
- Restore emoji icons (✅/📋/❌) in the README LiveBench Score Reference
  Source column, replacing the plain `v`/`f`/`x` letters
- Fix `Handle Checked Tasks` failing with `Duplicate header: Authorization` by
  passing `use_github_token: true` to the OpenCode action (the OIDC token
  exchange previously added a second `Authorization` header on top of the one
  persisted by `actions/checkout`); checkout now also fetches full history and
  the job grants `pull-requests: write` so the OpenCode CLI can open the PR it
  wraps task changes in (previously `403 Resource not accessible by integration`)
  after the task itself succeeded
- Fix the opencode-pr-comment workflow failing with
  `fatal: could not read Username for 'https://github.com'` during the OpenCode
  step's `git push` (process-3): with `use_github_token: true` the OpenCode CLI
  skips configuring git credentials, so push-capable jobs must persist the
  `actions/checkout` token and grant `contents: write`. process-3 now persists
  credentials, configures the git identity, and grants `contents: write`;
  process-6 also grants `contents: write` for its push path

Resolves #31


## [0.1.0]
### Added
- Add kimi-k2.7-code model scores to fix coverage issues
- Add job_task_overrides for opencode-pr-comment/process-6 to use code-implementation task type
- Add central model config (`data/model-config.json`) generated by maintenance and
  consumed by workflows at startup via `.github/scripts/resolve-model.sh`, so model
  upgrades no longer require editing workflow files
- Make model resolution fail closed: `.github/scripts/resolve-model.sh` has no default
  models and aborts the workflow when the config is unreachable or the entry is missing
- Treat `data/model-config.json` as real configuration: the maintenance run never
  overwrites it; drift is reported in a maintenance issue and applied only via a
  reviewed PR (checking the issue box makes OpenCode open the PR)

Resolves #12
