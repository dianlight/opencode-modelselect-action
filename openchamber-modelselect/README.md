# openchamber-modelselect

Work Status section for the modelselect plugin: the host draws the pick of
the open session (task, tier, the models chain when the session is on an
`auto-*` anchor, Think effort, Jev reason, Go quota) plus the
auto-update-router switch. A settings panel edits the plugin and extension
config, and a session action shows the pick of the session it was run on.

The status section is **host-rendered** (`contributes.statusSection.source`) —
no iframe. One local service (`service/src/main.js`, bundled to
`service/main.js`) is spawned by the host and is the extension's **only owner
of file I/O**:

| Path | Who calls it |
|---|---|
| `GET /status` | the host, while the section is shown (2 s), with `directory`, `locale` and the open `sessionId` when the host knows it |
| `POST /status` | the section's controls: `routing-sync`, `tier`, `models-toggle`, `exhausted-toggle`, `status-refresh`, `wait-arm` |
| `GET/POST /config` | the settings panel: one snapshot, then saves |
| `GET /chain` | the settings panel's Models tab |
| `GET /pick` | the background session action |
| `POST /quota` | OpenChamber's Usage page |
| `POST /session-events` | OpenChamber: the agent's permission requests and forms |

The panel therefore declares no `files` capability and no filesystem paths; it
is presentation only (`panel/src/main.js` shell, `plugin-tab.js`,
`ext-tab.js`, `models-tab.js`, `fields.js`, `api.js`, `dom.js`). Never edit the
bundles by hand.

Requires OpenChamber >= 2.8.2 (web, desktop and phone). That floor carries the
row icons and header status controls the section uses, the `sessionControl.answers`
grant and session events the service subscribes to, the `panel.mobile` opt-in
plus `ready.device` the phone panel needs, and actions that wait for app
readiness before they run. The source contract sends
`?directory=` and `?locale=`, plus `?sessionId=` on hosts that know the open
session (OpenChamber 2.9 and later); with a session id the section shows that
session, and without one it falls back to the newest `status-*.json` in the
open project. The session action is the session-scoped view on every host.

The session map the service writes is what lets the plugin detect OpenChamber
hosting even for sessions driven from the mobile app (same server, same project).
The phone loads opted-in extensions from that server: Work Status sections mount
without an opt-in, and this panel appears as a workspace-drawer tab because its
manifest sets `panel.mobile: true`.

## Install

Settings → Extensions → install from Folder / ZIP / URL pointing at
`openchamber-modelselect/`, then approve the request list once. It holds:

- the **local service** — the status section's reader, the panel's config
  store and the router switch. It runs with your own user access (no OS
  sandbox) and needs no `exec` or `socket` permission. Until it is approved the
  host answers `NO_SERVICE`, the section body stays empty and the panel shows
  how to allow it. The host wakes it on a clock (`service.schedule`) so the
  routing sync and the host-detection map stay fresh without a panel being
  open; there is no always-on polling process behind the approval line.
- the **usage provider** role (`quota`) — the card on Settings → Usage.
- the **session control** grant (`sessionControl`) — the service acts on
  sessions on its own; it uses it to send a message to a session.
- the **session answers** grant (`sessionAnswers`) — the service answers the
  agent's permission requests and forms for you, in the project you have open.
  Every answer is for that one request: an "always allow" rule stays a click
  in the app.
- the **session events** the service subscribes to (`permission-asked` and
  `question-asked`, with their content, plus `session-archived` and
  `session-deleted` to drop TTL permission grants when a session ends) — the
  permission's detail and the form's fields. Nothing else of the conversation
  is read.

Folder installs do not update themselves: reinstall from the same Folder/ZIP/URL
source to pick up a new version (see Update below).

## Build and test

```sh
cd openchamber-modelselect
bun install
bun run build   # service/ (Node bundle), panel/ and background/ (IIFE)
bun run check   # node --check on all three + openchamber-guest-check
bun run check:stale  # rebuild + fail if committed bundles differ (CI gate)
bun run test    # node --test test/
```

Always rebuild + commit all three bundles after editing a source file. The
extension never compiles TypeScript on the host, so a stale bundle ships stale
code; CI fails on a bundle that does not match its source.

The SDK is pinned to `@openchamber/sdk` `2.8.2` in `package.json` and `bun.lock`,
matching the `>=2.8.2` engine floor. That stable release documents the phone
panel opt-in, `ready.device` and action readiness, so the extension needs no
canary host. A bump
means: change the pin in `package.json`, run the four commands above, and commit
the three rebuilt bundles with it.

Tests: `status-view` (the host schema, every row state), `chain` (the models
preview), `status-service` (the real bundle over HTTP: status, controls,
config read/write, chain, pick, quota), `panel-frame` (the panel bundle in a
fake guest frame, with every `serviceRequest` forwarded to the real service),
`manifest`, `answers` (the values a form is answered with), `session-answers`
(the real bundle answering the agent's requests against a fake host).

## Update

Bump `version` in `package.json`, then reinstall / update from the same
Folder/ZIP/URL source.

## Status section (host-rendered)

The host asks the service for an answer and draws it itself; colours are theme
tones, never CSS, and the answer must match `guestStatusViewSchema` or the
whole section is refused. `requiresProject` hides the section when nothing is
open. Every fixed row carries a Remixicon `icon` name (`task-line`,
`stack-line`, `cpu-line`, `brain-line`, `lightbulb-line`, `git-branch-line`,
`time-line`, `timer-line`) so it is recognizable at a glance; budget and
Exhausted-detail
rows stay icon-free. Rows, in order:

- `Task` — status-file task type, `unlisted task` warning badge when it is
  absent from `model-config-cache.json`;
- `Tier` — the picked tier, with a status dot from the last Go probe
  (success = OK, error = exhausted, muted = unknown) and the explanation in its
  tooltip. When the global OpenCode config has a modelselect entry the row carries a
  `select` (auto / go / free) that writes the plugin option, so the tier
  changes without opening the panel;
- `Delivery` — the host turn event for the session: `running` (info),
  `idle` (success), `failed` (error), `waiting` (warning, an ask left to the
  user when answers are off) or `retrying` (warning, a running turn with a
  failed ref inside its retry window), with an activity icon and the same tone
  as a dot; the reply preview, error, or retry ref + countdown is in the
  tooltip. The host schema draws static rows only, so the icon cannot animate;
- `Model` (non-auto sessions) — `provider/id`; `suggest only` info badge (and
  tooltip) while the plugin runs in trial mode;
- `Think` (non-auto) — effective effort (`High`, `Low (manual, task High)`);
- `Jev`, `Source` (non-auto);
- chain rows (`auto-rosetta`, `auto-small`, and the
  specialized `auto-tts`, `auto-speech`, `auto-embedding`, `auto-music`,
  `auto-decision`, `auto-router`, `auto-tool-call`, `auto-image`,
  `auto-video`, `auto-transcription` sessions) —
  the used model titles a closed list, each row prefixed with its chain
  position (`#2 opencode/model`). The header is an accordion: a down/up
  chevron icon flips with the state, and the toggle is an icon-only `▾` /
  `▴` button whose words (`Show all N chain models` / `Hide list`) live in
  the header's tooltip. It opens the preview chain from the first candidate
  up to the model actually used, drawn in reverse (used first): `used`
  success, a ref the session failed on `error`, blocked candidates
  `error`/`warning`, standby `info`, skipped `warning`. The used row's badge
  names the anchor and its tooltip carries Think, Jev, Source, limits and
  caps (the rows above fold into it); every other row's tooltip carries rank,
  reason, side, score, cost, context, output and the usage bar label, plus a
  one-line `log:` excerpt (HTTP status, gate, newest message) when the plugin
  persisted a redacted exclusion log for that ref. At most eight chain rows
  plus a `+N earlier candidates` note;
- `Updated` — the pick's age (`just now`, `4m ago`), `last known` warning
  badge past ~10 min, session id + timestamp in the tooltip, and an icon-only
  `⟳` action (words in the tooltip) that drops the service's short caches and
  syncs `routing.json` once when the router is on;
- `Wait` — the plugin's manual `/modelselect wait`, always drawn so the
  section can arm one: `idle` with an icon-only `⏱` arm button (default 12h
  cap; the wait wakes at the earliest latch expiry, not after the cap), or
  the remaining cap (`2h 0m left`, warning dot) with an icon-only `■` stop
  button; `restarting` (info dot) while an auto re-send is queued and being
  watched. The plugin owns `wait-<sessionID>.json` and the row only renders
  it; the button posts the `wait-arm` control, which records the intent in
  `wait-requests.json` for the plugin to poll (the plugin never writes that
  file). The toggle resolves the session from the request or the newest
  status. A wait also stops on a new prompt, a model switch or a disposed
  session;
- one line per model under each Console budget (`<budget> — <model>`:
  `$spent / $limit`, progress bar tone by consumed percent, reset in the
  tooltip); hidden when the snapshot has no budget model data;
- one generic `Exhausted` row (`value` = the number of fresh free-tier
  latches, warning dot). It is an accordion too: a down/up chevron icon flips
  with the state and the toggle is an icon-only `▾` / `▴` button whose words
  (`Show details` / `Hide details`) live in the row's tooltip. It opens one
  `note` per latch (`Free tier exhausted — <model> — retry in 2h 15m ·
  <detail>`, `Rate limited` for the 1h window), the countdown recomputed on
  every poll; `Hide details` folds them again;
- The router switch is **not a row**: `Auto-update router` is a header
  `controls` select (On / Off, id `routing-sync`), so it never spends one of the
  16 rows — the freed slot goes to a budget or latch row.

States: `plugin-missing` (no readable modelselect entry in the global OpenCode
config — one short row; the full fix is on the extension card, see below),
`no-pick` (plugin installed, no routed turn yet).

### Effective model limits

The `limits` part of the used row's tooltip names the concrete model's
context and completion window plus its source in parentheses: `gateway` when
the gateway model list publishes `context_length` and
`max_completion_tokens`, or the labeled `catalog` fallback when the gateway
omits both fields (or the plugin cannot read the gateway). No hard-coded
virtual 2M/128k limits remain: when no gateway entry is available the virtual
anchor carries the unknown limit box (0/0, treated as an unknown window by
the host), the gap is recorded in the plugin's `catalog-miss.json` ledger,
and the status row omits `limits`.

## Where the fix text lives

The service calls `createServiceHost().needsConfiguration(message)` once per
state change, so OpenChamber shows "Add the modelselect plugin to
`~/.config/opencode/opencode.json(c)`" on the extension's card instead of
inside a row of the section. That global config is the plugin's single home:
OpenCode loads it for every instance — OpenChamber's managed server and
standalone TUI alike — and merges it with the per-instance config OpenChamber
owns. This extension never writes to the OpenChamber-owned config; the old
`~/.config/openchamber/opencode.managed.json` entry is no longer used.

## Routing sync

The Jev routing categories (`~/.config/openchamber/routing.json`,
stored-deviations shape) are kept fresh from two places, both best-effort:

- The plugin, before every turn (the `prompt` + `context` hooks) while
  the router sync is ON — the plugin routes the pick itself (only virtual
  `modelselect/auto-*` sessions) and never hands off to OpenChamber's routing.
  Stateless callers (OpenChamber Small Model, OpenCode one-shot title /
  generate) have no session hooks; `autoSmallModel` pins the Small Model
  row to `modelselect/auto-small`, and the local proxy resolves the
  `small-model` chain for that request without session headers. The
  specialized `modelselect/auto-*` anchors route through the same chain and
  model-type compatibility gate for their task type. It
  latches a failed candidate and retries the next one in the same call,
  so any responsive model in the chain can answer.
- This service, on host-scheduled wakes: at most once every 30 s per project,
  and immediately when the switch is turned back on. Saving plugin options
  writes the config only; routing refreshes on the next plugin sync or wake.
  A read of `/status` never writes it. The manifest declares two cron entries,
  `routing-refresh` (every minute) and `quota-probe` (every five minutes); both
  post to `POST /schedule`, which the service accepts with the SDK's wire
  contract. A wake with no remembered or previously seen project succeeds
  without refreshing anything, and the service starts no timer of its own.

Host automations are the only scheduler — there is no extension-side timer to
fall back to. Setting `"automations": false` in your global `opencode.json`
disables these wakes, so scheduled routing refresh stops entirely. A router
switch toggle still refreshes immediately, and a `/status` read still stamps
the host-detection map, so the data converges when you next look at the card.

The header control (`Auto-update router`, On / Off, id `routing-sync`) writes
`.opencode/.modelselect-cache/routing-sync.json`
`{"sync": true|false}`; a missing/unreadable/non-boolean file means ON.
The settings panel's Extension tab toggles the same file through the service.

The sync logic is the shared, dependency-free core (`core/routing.js` at
the repo root); the service wraps it in a plain-fs adapter (`store.js`).

- Source: plugin `task-types-cache.json` (`jev_criteria` + `agent`) plus
  `model-config-cache.json` (`go`/`free` per task type).
- `autoPreference` from the modelselect plugin options in the global OpenCode
  config picks the `go` (`go-first`) or `free` (`free-first`,
  default) side for every category and for `fallback` (which follows
  `generic`). Missing `autoPreference` means `free-first`.
- Category `description` is the `jev_criteria` verbatim (what Jev reads).
  Empty criteria are ignored: never created, disabled when already present.
- `agent` is written only when the task type defines one, otherwise the
  user's value is left alone. `variant` is never touched.
- Stale entries (stored ids that are no task type) are disabled
  (`disabled: true`), never deleted. Writes happen only on diff; all
  failures are silent so the section never breaks.
- Free-tier latch (per model): while `.opencode/.modelselect-cache/free-quota.json`
  carries a fresh entry for a model (12h for spent quota or 1h for
  transient rate limiting, written by the plugin on a real free-side
  failure — Zen has no free-quota endpoint), the sync forces the `go`
  side for that model's categories and `fallback`, whatever
  `autoPreference` says; every other category keeps its preference, and
  expiry hands the choice back. A legacy model-less entry still forces
  every category. The section renders one countdown note per fresh entry.

## Session map (host detection)

The service is the **sole writer** of
`.opencode/.modelselect-cache/openchamber-sessions.json`
(`{version:1, sessions:{<sessionID>: lastSeenEpochMs}}`), the evidence
file the plugin reads to detect OpenChamber hosting (see
`plugin/README.md`, Host detection). Behavior:

- every status read stamps each session id it finds in the project's
  `status-*.json` files (throttled to one write per 60 s), so a previously
  routed session counts as evidence — this is the only write a read performs,
  and it is the service's own file, never the project's routing config;
- before the first routed turn there is no session id to stamp, so it uses
  the synthetic key `openchamber` — the plugin's setup probe reads any
  fresh entry, so a fresh project is still detected;
- every write age-prunes entries older than 30 days (same window as the
  plugin read — keep `SESSION_MAP_TTL_MS` in sync with
  `plugin/src/shared/host.js`);
- with no workspace subscription, archived/deleted sessions are cleaned up
  by that 30-day prune instead of immediately;
- writes go through a temp file + rename and never throw.

The plugin only ever reads this file. A session that has never routed has
no entry, so the plugin's per-session `/modelselect` line can report
`standalone` until its first turn even while project-level detection is
already on.

## Answers (session control)

`contributes.sessionControl: { answers: true }` puts the `sessionAnswers` line
in the approval dialog: the service may answer the agent's permission
requests and forms for you. OpenChamber posts every `permission-asked` and
`question-asked` event to `POST /session-events`, and the service answers:

- a **permission** is allowed once, with a message that says the extension
  allowed it. An answer is for that request only — nothing the service does
  creates a standing rule, so "always allow" stays a click in the app;
- a **form** is answered with the values the service already holds: the
  session's project directory, and the plugin's pick for that session (model,
  task type, tier). Every other field keeps its default, and a field whose
  `when` conditions do not hold is not filled at all;
- a **page** is never answered — a page cannot be answered from a service — so
  it is sent to the session, which closes it as when you write in the chat.

Only the project the extension was asked about is answered (the section
polled it, or the panel named it). A request in any other project is left
alone.

**The switch is off by default.** The manifest grant is static, so OpenChamber
keeps posting the events; the service drops every one of them unanswered until
`"sessionAnswers": true` is written to `~/.config/openchamber/modelselect.json`
— Session control → `sessionAnswers` in the settings panel's Extension tab.
Off, a permission prompt or a form waits for you exactly as before.

A request that settled meanwhile — you answered it in the app, or on another
device — comes back as a 404. The service logs that and moves on: it never
repeats an answer for a request that no longer exists.

## Waits (stateless checks)

`POST /waits/start` and `POST /waits/check` implement the OpenChamber wait
surface (SDK `>=2.7.3`). The host owns each wait and stores the JSON `state`
that `/waits/start` returns; it posts that state back with every due wait in a
`/waits/check` envelope. The service keeps **no wait state at all** — not in
the data folder, not in memory — so it can restart between checks (or have the
data folder wiped) and still answer.

Every check re-reads `.opencode/.modelselect-cache/free-quota.json` and
`routing-sync.json` for the wait's project (the `directory` arg, or the last
project the extension saw). When that live read differs from the posted state
the wait fires with a summary of the current state; otherwise the answer
carries the fresh state for the host to store. A wait left out of the envelope
simply keeps waiting.

This is not the plugin's manual model wait (`/modelselect wait` + the Work
Status arm button): that one is armed per session, lives in
`wait-<sessionID>.json` (plugin-owned) and `wait-requests.json`
(service-owned), and its row and `wait-arm` control are documented under
[Status section](#status-section-host-rendered).

## Session action

`contributes.actions` adds **Model select pick** to a session's menu. The host
runs actions only once the app is ready (OpenChamber >= 2.8.2), so the
extension does no waiting of its own: it never guesses the OpenCode server port
and never posts a forced config reload. It runs
in the background entry (`background/main.js`, no UI): `GET /pick?session=…`
returns the one-line summary (`bugfix · free · opencode/zen-free · High ·
5m ago`, with `last known` past ~10 min) and the frame shows it as a toast with
Copy. Without a routed turn the toast says the session routes on its first
turn.

## External config (`modelselect.json`) + model autoset

`~/.config/openchamber/modelselect.json` (user-editable, all keys
optional) holds the global defaults (the `mode` key is gone — the
virtual `modelselect/auto-*` models are the routing switch now):

```json
{
  "autoSmallModel": false,
  "autoWalkthroughModel": false,
  "smallModelTask": "small-model",
  "walkthroughModelTask": "review",
  "sessionAnswers": false
}
```
- `autoSmallModel: true` writes the virtual `modelselect/auto-small`
  anchor into `settings.json` + `preferences.json` as
  `smallModelOverride` (with `smallModelUseDefault: false`); the plugin
  proxy resolves the `small-model` chain for each stateless request and
  retries failed candidates inside it. `autoWalkthroughModel: true`
  writes the resolved concrete `walkthroughModelTask` model as
  `walkthroughModelOverride` (the Settings → Sessions → Changes
  Walkthrough Model row; the per-panel Walkthrough model picker
  defaults to the small model). Both follow the same go/free
  preference and active free-tier latch window as the categories, write
  only on diff, and never touch `variant`. Session anchors such as
  `modelselect/auto-free-first` (deprecated) and `modelselect/auto-go-first`
  (deprecated) remain routing switches and are never persisted as overrides.
- `sessionAnswers: true` opts the local service in to answering the agent's
  permission requests and computable forms on the user's behalf (default off,
  via Session control → `sessionAnswers` in the settings panel's Extension
  tab). Without it the service stays read-only and an unanswered permission or
  form stalls the turn until you answer in the app.

## Usage provider (quota)

The service declares `provides: ["quota"]` and lists `opencode` +
`opencode-go` in `contributes.quota.providers`: after the host's one-time
approval the service receives the real keys OpenCode holds for those two
providers, and nothing else. `POST /quota` (`usage.read`) answers with:

- `windows` — Go rolling / weekly / monthly meters (`usedPercent`, `resetAt`),
  refreshed live from the Go usage endpoint with the host key (8 s timeout,
  one attempt per minute) and from the plugin's `usage-limits.json` snapshot
  when the live call fails or no key arrives. The live reading is never
  written over the plugin-owned snapshot.
- `models` — one entry per canonical model in the routing chains (v2 task
  table + registry; the v1 catalog when no v2 cache exists), keyed by the
  canonical id. Its window is titled `<model-slug>[<provider tags>] <usage>`
  (`gpt-5-6-luna[GO,ZEN] monthly`, `… retry 8h 24m`, `… no data`), so a model
  served by several providers reads as one short line; the numeric percent is
  drawn at its right by the host. The slug, not the display name, is the model
  identity used everywhere else in modelselect. The usage is the most binding local state: a
  fresh latch (soonest retry), else a Console budget, else the Go window, else
  `unavailable` when no provider is served, else `no data`. Beyond Go there is
  no per-provider usage endpoint, so nothing is invented.

The host caps the answer at 32 provider windows and 64 models and draws only
the first window of each entry, so one entry summarizes a model's variants.
Provider tags are plain text (`GO`, `ZEN`, `GGL`, `ORT`, …): the row renders no
icons and no tooltips.

The quota call carries no project, so the service answers with the project it
was last asked about (the section or the panel) and says "open a project" when
it has none. (The host spawns a service with the extension folder as its
working directory, so reading `process.cwd()` — what 0.7.0 did — can never
find a project cache.)

## Timeouts

Two surfaces carry their own local timeouts; neither relies on a host
provider timeout, which governs neither the proxy walk nor raw fetches:

- **Proxy upstream attempts** — the plugin's per-attempt timeout (60 s
  default, `UPSTREAM_ATTEMPT_TIMEOUT_MS` in `plugin/src/proxy.js`, settable
  via the `proxyAttemptTimeoutMs` plugin option). A hung candidate is
  aborted, gets no extra local retry, and the walk advances once.
- **Quota/catalog fetches** — the plugin's local abort timeouts (2.5 s for
  the local usage-limits endpoint and the live catalog, 8 s for the Zen
  usage fallback). A timeout fails soft: the Zen fallback runs once, and if
  every fetch fails the previous snapshot (or none) is used; the
  fire-and-forget refresh never stalls a turn.

Structured quota data is parsed directly; fingerprint classification
(`freequota.js` / shared core) applies only to unstructured failed-request
bodies and never runs as a synthetic probe. Latch TTLs in
`core/free-quota.js` are retention windows, not retry TTLs, and are
unchanged. The OpenChamber floor above is `>=2.8.2`
(`engines.openchamber` in `package.json`): 2.8.2 is the release that runs
actions only once the app is ready.

## Settings panel

The `Model select` rail icon (`panel/index.html` → `panel/main.js`) opens a
three-tab settings panel; on the phone the same panel is a tab in the workspace
drawer (`panel.mobile: true`). It reads one `GET /config` snapshot on open and
writes through the service, so it needs no file grants of its own. The frame
reads `ready.device`: on a phone it uses a ~360px touch layout with 44px tap
targets, wrapping rows and safe-area padding, and leaves height management to
the drawer instead of calling `setHeight`:

- **Plugin tab** — the modelselect entry's `options` inside the user's global
  OpenCode config (`~/.config/opencode/opencode.json` / `opencode.jsonc`),
  shared by OpenChamber and standalone OpenCode. Covers tier,
  autoPreference, taskType, defaultTaskType, announce, the OpenChamber
  host force, the maxCost slider (0 … catalog max, rightmost = No limit,
  with tick labels for the catalog min/max blended cost from the plugin's
  `model-config-cache.json`), verbose / suggestOnly / continuation,
  historyChars, configRefreshMinutes, rateLimitRetryBudgetMs, waitMaxMs, the Jev fields, configUrl,
  taskTypesUrl, fallbackModel, agentTaskMap (JSON), and the write-only
  `token` / `jevToken` password fields (blank = keep the stored value,
  never rendered and never returned by `/config`). Save is read-modify-write
  inside the service as a surgical JSONC edit: comments, key order, unknown
  option keys and unknown top-level config keys are preserved, and the Save
  button stays disabled until something actually changed (secret drafts count
  as a change; after a successful save the drafts clear and the button gates
  again). String / tuple entries are converted to `{ package, options }` in
  place. A missing entry shows an "Add to global config" button that writes a
  bare entry and reloads the panel. An unparseable config shows an error
  banner and no form — nothing is ever written over it. After a successful
  save the service writes the config and answers; OpenCode applies the new
  options on its next config reload or restart.
- **Extension tab** — the router-sync switch (project
  `.opencode/.modelselect-cache/routing-sync.json`, same file the status
  section toggles) plus `~/.config/openchamber/modelselect.json`
  (`autoSmallModel`, `autoWalkthroughModel`, `smallModelTask`,
  `walkthroughModelTask`; created on first save, unknown keys preserved).
  Applies on the next turn — no restart.
- **Models tab** (read-only preview) — a task combo plus the model chain
  `GET /chain` returns for that task, in the order the saved configuration
  would use it: effective side first (pinned tier, else the auto preference
  with free-quota failover), each side score-best-first. Rows show the model
  name, provider, context window (`200k ctx`, before the score), score,
  blended + in/out costs, themed media icons top-right (file-text, image,
  file-pdf, audio, video, attachment; unknown modalities render as their
  name), each with a tooltip + click-to-toast description, and a
  usage-status bar computed by the service (Go rows: the consumed monthly
  quota window from the plugin's `usage-limits.json` snapshot — width =
  percent, tone by limited/thresholds; free rows: availability — full unless
  latched; excluded rows: the blocking reason at full width); cost stays as
  text in the meta line, never in the bar. Unused chain candidates are
  shown as `failover #N` standbys, not exclusions. Excluded rows
  are grayed with the reason (`quota latched · retry in …`,
  `go quota spent · resets …`, `over maxCost $…`,
  `not in runtime inventory`, `provider not allowed`, `no cost data`)
  and carry an alert icon that opens the exclusion detail inline: the
  cause, the gate, the latch window, and the plugin's redacted error log
  (`exclusion-log.json`, status + message + response body) with a
  **Copy log** button. The copied log names the actual gate (`free-quota latch`
  for a per-model latch, `shared 429 backoff` for the account-wide 10-minute
  backoff) with its own retry deadline, and shows `evidence until` (1h log
  retention) instead of a quota countdown when no latch applies.
  The pick gets a PICK badge; when every variant is blocked the preview
  shows the configured fallback instead and names the blockers. The task combo sits inline with a themed eye / eye-off button
  that hides/shows the excluded rows. The chain mirrors
  `plugin/src/shared/select.js` without the live network probe, reusing the
  shared core (`lookup`, `model-ref`, `budget`, `free-quota`) via
  `service/src/chain.js`. Capability data comes from the catalog rows
  (`context` + `modalities`, enriched by maintenance from the curated
  `config/model-capabilities.yaml` table + the models.dev registry;
  rows without data omit the ctx segment and icons, and the pane says
  so outright: when no row carries capability data it shows how to
  refresh the plugin cache).

  The shell renders once: later host `ready` snapshots (pushed while a
  session runs) refresh the theme and the phone/desktop device class, but never
  re-render, so the active tab and unsaved edits survive. Reopen the panel to
  reload from disk after switching projects.

## Notes

- The section never reads a token itself. `Go ok` / `Go out` / `unknown`
  and the `jev=` reason come from the plugin's own resolution, which reads
  OpenCode's `auth.json` when the server has no `OPENCODE_API_KEY` in its
  environment (always the case here, since OpenChamber spawns its own
  server) — so `unknown` here usually means the plugin found no key at all.
  See `plugin/README.md` (Token resolution).
- Task-type names come only from the plugin's
  `model-config-cache.json` (no model lists are hardcoded). Remote
  fallback for reference:
  `https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-config.json`
- The service is loopback-only and every request must carry the host's
  `Authorization: Bearer $OPENCHAMBER_SERVICE_TOKEN`; it binds
  `127.0.0.1:$OPENCHAMBER_SERVICE_PORT` and copies no host secrets from
  its environment.
- No height management: the host sizes the section to its rows (16 max).
