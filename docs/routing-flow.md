# Plugin/Extension Routing Flow Schemas

Canonical flow documentation for sessions that select `modelselect/auto-rosetta`
(or specialized `modelselect/auto-*` anchors; legacy `auto-free-first` and
`auto-go-first` are still documented below). Keep this file synchronized
with any change to the routing, failover, protocol handling, translation, or ownership
behavior described here.

> **Deprecated:** `modelselect/auto-free-first` and `modelselect/auto-go-first` are deprecated.
> Migrate to `modelselect/auto-rosetta`. They remain selectable during the deprecation period
> and emit a console warning when used.

## Non-deprecated virtual anchors

All non-deprecated `auto-*` anchors are chain-based for selection: each maps to a task
entry and resolves through the ranked chain (`resolveModel` → `chainAll`), gated by
availability, quota latches, provider allowlist, media/context/budget, protocol and
model-type compatibility. They differ in when the chain is walked and where the request
is dispatched.

| Anchor | Task / model-type scope | Chain behavior | Dispatch / scope |
| --- | --- | --- | --- |
| `auto-rosetta` | General chat; inherits the configured free/go preference | Yes; sticky upstream, so the chain is used on the first turn and again only when the pinned pick becomes unusable | Proxy; presents as OpenAI Responses and translates to the upstream protocol. Main replacement for the deprecated anchors |
| `auto-small` | `small-model` only: commit messages, titles/renames, summaries | Yes; always resolves the `small-model` chain, in sessions too | Proxy/stateless utility calls; the proxy walks the chain inside one request. The only `auto-*` allowed to persist as `smallModelOverride` |
| `auto-router` | `router`: model routing/orchestration | Yes; normal chat chain | Chat-typed; dispatches through the proxy |
| `auto-tool-call` | `tool-call`: function/tool calling | Yes; normal chat chain | Chat-typed; dispatches through the proxy |
| `auto-tts` | `tts` only | Yes; gated to TTS-capable models | Non-chat; proxy pass-through to the native speech endpoint, no Responses/chat translation |
| `auto-speech` | `speech` only: speech/realtime audio | Yes; gated to speech-capable models | Non-chat; proxy pass-through |
| `auto-embedding` | `embedding` only | Yes; gated to embedding models | Non-chat; proxy pass-through to `/embeddings` |
| `auto-music` | `music` only | Yes; gated to music models | Non-chat; proxy pass-through |
| `auto-decision` | `decision`: classification/routing | Yes; resolves the decision chain | Non-chat; dispatches natively to the systemone base, not through the proxy |
| `auto-image` | `image` only | Yes; gated to image models | Non-chat; proxy pass-through |
| `auto-video` | `video` only | Yes; gated to video models | Non-chat; proxy pass-through |
| `auto-transcription` | `transcription` only: speech-to-text | Yes; gated to transcription models | Non-chat; proxy pass-through to `/audio/transcriptions` |

The model-type gate is `exclusionReason` in `core/chain.js`: a TTS anchor cannot select a
chat model, and a chat anchor cannot select a TTS model. `auto-rosetta` is the only anchor
that translates wire protocols, and `auto-small` is the only anchor with a persistence
exception (the Small Model override).

## Ownership

- **Plugin** (`plugin/src/v2.js`, `plugin/src/proxy.js`) owns routing and dispatch.
- **Extension** (`openchamber-modelselect/`) configures, observes, and reports only.
- The session anchor is chosen in the OpenCode model picker, not in the extension panel.
- `autoPreference` from the extension panel is a fallback for `auto-small`, non-virtual
  sessions, and `routing.json`; it does not re-route an anchored session.

## Command help (`/modelselect help`)

The plugin command handler lists supported commands and arguments without changing
routing or session state. Help uses the shared synthetic-message delivery path
(no model turn when supported), with the existing prompt fallback when synthetic
delivery fails. Unknown arguments point to `/modelselect help`; no-argument status
behavior is unchanged.

## Per-session disable (`/modelselect off|on`)

`/modelselect off` writes `<cacheDir>/disabled-<sessionID>.json` (`{disabled:true}`).
While set, the plugin treats the session as hands-off: no task/model routing, no
rosetta anchor restore, no virtual request stamping/re-resolution, and no
retry/failover actions. If the session is still on a `modelselect/auto-*` anchor,
the command (and the context hook as a safety net) switches it to the last
resolved concrete pick, then status model, then `fallbackModel` so traffic leaves
the proxy. Off also cancels armed wait state and clears pending failover/retry
bookkeeping (failover arm, queued rate-limit retries, translation-blocked marker,
auto-resend marker, wait-request dedupe/failover timestamps). In-flight wait and
failover handlers recheck the disabled flag before switching models, writing
status, emitting wait prompts, or forcing a retry, so a late async retry cannot
override the manual selection made while disabling. `/modelselect on` removes the
flag; routing resumes only after the user selects a `modelselect/auto-*` model again.

## Activity flow

```mermaid
flowchart TD
  subgraph Legend["Legend / placement"]
    L1["OpenCode engine"]:::opencode
    L2["Plugin routing owner"]:::plugin
    L3["Extension config/observer"]:::extension
    L4["OpenChamber UI"]:::openchamber
  end

  S([Start: session model is auto-free-first or auto-go-first]):::opencode
  C1{"Selected model is a virtual auto-* anchor?"}:::plugin
  Restore{"Pending auto-origin return to anchor?"}:::plugin
  Mark(["Mark session virtual; pin free-first or go-first"]):::plugin
  Skip(["Skip routing; use selected real model"]):::opencode
  Resolve(["Resolve model from ranked chain"]):::plugin
  LatchCheck{"Fresh free-quota latch for candidate?"}:::plugin
  WriteStatus(["Write status-SESSION.json with real pick"]):::plugin
  Stamp(["http.request stamps x-modelselect-* + body.model"]):::plugin
  Proxy(["Proxy forwards to Zen/Go base"]):::plugin
  OkCheck{"HTTP status < 400?"}:::plugin
  Done([Turn complete / next prompt]):::opencode
  Classify(["Classify failure: rate-limit, paid-limit, catalog miss, protocol"]):::plugin
  ProtoCheck{"Protocol mismatch?"}:::plugin
  Failsoft(["switchModel to real pick; persist auto-origin"]):::opencode
  FreeCheck{"Failing side is free?"}:::plugin
  ArmedCheck{"Failover armed and within TTL?"}:::plugin
  Failover(["Force retry; re-resolve past tried refs"]):::plugin
  RLWait{"Chain exhausted with rate-limit trigger ref?"}:::plugin
  RLRetry(["Wait ≤ budget, retry trigger ref in expiry order"]):::plugin
  Report(["Emit fallback report to session"]):::plugin

  ExtCfg{"Extension routing-sync on?"}:::extension
  ExtAnswers{"Extension sessionAnswers on?"}:::extension
  View(["OpenChamber Work Status polls /status"]):::openchamber
  PickAction(["Session action shows /pick toast"]):::openchamber

  S --> C1
  C1 -->|Yes| Restore
  C1 -->|No| Skip
  Restore -->|Yes| Mark
  Restore -->|No| Mark
  Mark --> Resolve
  Resolve --> LatchCheck
  LatchCheck -->|Yes| Resolve
  LatchCheck -->|No| WriteStatus
  WriteStatus --> Stamp --> Proxy --> OkCheck
  OkCheck -->|Yes| Done
  OkCheck -->|No| Classify --> ProtoCheck
  ProtoCheck -->|Yes| Failsoft --> Report
  ProtoCheck -->|No| FreeCheck
  FreeCheck -->|Yes| ArmedCheck
  FreeCheck -->|No| ArmedCheck
  ArmedCheck -->|Yes| Failover --> RLWait
  RLWait -->|Yes| RLRetry --> Resolve
  RLWait -->|No| Report
  ArmedCheck -->|No| Report

  S -.-> ExtCfg
  S -.-> ExtAnswers
  WriteStatus -.-> View
  WriteStatus -.-> PickAction

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
  classDef extension fill:#22c55e,stroke:#15803d,color:#052e16;
  classDef openchamber fill:#06b6d4,stroke:#0e7490,color:#083344;

  class S,Skip,Failsoft,Done opencode;
  class C1,Restore,Mark,Resolve,LatchCheck,WriteStatus,Stamp,Proxy,OkCheck,Classify,ProtoCheck,FreeCheck,ArmedCheck,Failover,RLWait,RLRetry,Report plugin;
  class ExtCfg,ExtAnswers extension;
  class View,PickAction openchamber;
```

## Hook-response branch (`session.http.request`, OpenCode >= 2.4.4)

**Current (with `2026-12-04-plugin-http-response-intercept` applied).** On every
model HTTP request the plugin's `session.http.request` hook first checks the
hook-response surface, gated on the serving OpenCode version:

- **Floor.** The branch is active only when `ctx.app.version >= 2.4.4`, for
  bundled and external/shared/standalone servers. Below the floor, or with an
  unknown/missing version, the branch is disabled and the request takes the
  existing proxy-routing path unchanged.
- **Answer.** When `event.response` is set (any `Response`, buffered or
  stream), OpenCode receives it as the model answer for that request. No
  upstream transport is started for that request, the request body is not
  rewritten, no `x-modelselect-*` headers are stamped on it, nothing is
  re-encoded, and the event is otherwise untouched. An unusable response
  value is left in place; no transport is started. Only classification and
  outcome are logged — never response bodies, request bodies, or
  credentials.
- **Decline.** When `event.response` is not set, normal modelselect routing
  and failover continue exactly as in the current flow above, including
  `auto-llm-bridge` / `auto-rosetta` translation and proxy retries.
- **No persistence.** Interception is for the current request only: it is
  never written as a model pick, `lastVirtualPick`, override, or routing
  anchor, and it does not change `event.model`; the next prompt resolves
  through the same virtual anchor as before.
- **Status.** The request is recorded in the session status file as
  `source = <pick-source>+intercept`, keeping the current pick/tier/task
  values; repeated physical attempts in the same turn are deduped (one
  write per turn), and the write is display-only best-effort. Failover
  classification treats the outcome as a shared-table entry
  (`decideIntercept` in `core/failover.js`: `intercept` terminal answer,
  `intercept-declined`, `intercept-error`; no retry, no latch, no
  re-resolve). See `plugin/README.md` and `core/failover.js`.

### Current flow schema

```mermaid
flowchart TD
  Req(["Model HTTP request"]):::opencode
  Hook{"session.http.request hook"}:::plugin
  Floor{"ctx.app.version >= 2.4.4?"}:::plugin
  RespCheck{"event.response set?"}:::plugin
  Answer(["Return event.response unchanged; no upstream transport; no stamping"]):::plugin
  Normal(["Normal routing + failover (proxy, translation, retries)"]):::plugin
  Rec(["Record +intercept status; no persisted pick"]):::plugin

  Req --> Hook --> Floor
  Floor -->|No: disabled| Normal
  Floor -->|Yes| RespCheck
  RespCheck -->|No| Normal
  RespCheck -->|Yes| Answer --> Rec

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
```

### Target flow schema

```mermaid
flowchart TD
  Req(["Model HTTP request"]):::opencode
  Other(["Other plugins may set event.response"]):::changed
  Floor{"Serving OpenCode >= 2.4.4 (bundled or external)?"}:::changed
  RespCheck{"event.response set?"}:::changed
  Answer(["Hook-provided answer wins for this request only; no upstream transport"]):::changed
  NoLog(["No body/credential logging; no re-encoding"]):::changed
  Rec(["Deduped +intercept status; no pick/override/anchor change"]):::changed
  Normal(["Unchanged proxy routing + failover when no response / below floor"]):::plugin
  Table(["Shared failover table: intercept / intercept-declined / intercept-error"]):::changed

  Req --> Other --> Floor
  Floor -->|No| Normal
  Floor -->|Yes| RespCheck
  RespCheck -->|No| Normal
  RespCheck -->|Yes| Answer --> NoLog --> Rec --> Table

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
  classDef changed fill:#ef4444,stroke:#991b1b,color:#ffffff;
```

Current applied schema matches the target for this branch; remaining target
items live in `## Target flow (proposed: routing-flow-fluid-failover)`.

## Auto-rosetta virtual model

`modelselect/auto-rosetta` is a virtual model exposed to OpenCode as OpenAI
Responses (`api.type=aisdk`, `package=@ai-sdk/openai`, endpoint `responses`).
It is a different type of virtual: sticky upstream, failover only.

First turn resolves the concrete upstream with the normal
task/tier/preference/availability/quota/budget/media/failover rules (plus the
translatable-protocol filter below) and pins it. Later turns reuse that pinned
upstream as long as it stays usable (in runtime inventory, not freshly latched,
not in this episode's `tried`, translatable protocol, media-compatible). The
session never switches upstream every turn and never leaves its virtual anchor
on protocol mismatch — the proxy re-syncs and retries through the proxy.

A switch happens only when the pinned pick becomes unusable. That switch goes
through the normal failover report path, so the chat gets a compact explanation
of why: `chain failover — excluded N: <ref> (<reason>), …; using <next>` for
refs actually blocked this session, followed by `not tried M: <ref>, …` for
still-usable chain candidates. Selection-time gate exclusions (for example
`not in runtime inventory` variants) join the blocked refs, and a long run with
the same reason collapses to `+K more (same reason)`; full detail remains
available through status/doctor. `<next>` (the model now being used) is never
itself listed as excluded, and usable chain candidates that were not tried are
never labelled `not in runtime inventory`. Each reason is the most specific cause
known for that ref: a later generic host symptom (`error:provider.invalid-output`)
never replaces an already classified cause (`auth`, `rate-limited`, …), and when
the proxy hid the upstream status the fresh per-model latch supplies it (a 429
shows as `rate-limited`, a 401 as `auth` unless its body is an empty wallet,
which shows as `paid-limit`/`exhausted`). A model refusal / content-filter
rejection shows as `refusal` and an upstream request-shape validation failure
(`provider.invalid-request`, e.g. `[validation_error] input/5/output: must be
string`) as `invalid-request`; both retry on the next chain candidate and never
latch quota, since neither says the model is dead (another provider's policy or
endpoint may accept the same prompt/history). A truncated provider stream
(`provider.invalid-output`, e.g. "OpenAI Chat stream ended without
finish_reason" — a 200 stream that died mid-answer) shows as `invalid-output`
and retries the same way, never latching: the next candidate's stream may
complete the turn. The retry tail names the concrete failed ref from the
session's last pick even on turn 1 / concurrent aux steps, never the virtual
anchor itself, so the cascade always excludes a real candidate. The selection-time fallback
summary is suppressed while the sticky pick is reused, and it never prints
`; using <ref>` when `<ref>` is itself in its excluded list.

Every turn the chat shows the used upstream:
`[modelselect: task=… tier=… → <provider>/<model> $<cost>/1M #<pos>/<len>]`
(`$…/1M` blended price when known, `#pos/len` chain position when known).

Translation path (proxy, `plugin/src/proxy.js` + `plugin/src/shared/rosetta-translate.js`, fallback `plugin/src/shared/llm-bridge-translate.js`):

1. OpenCode sends a Responses-shaped request to the modelselect proxy.
2. `http.request` stamps `x-modelselect-*` headers including `x-modelselect-virtual:auto-rosetta` and the selected upstream `x-modelselect-endpoint`.
3. The proxy translates the Responses request to the upstream target protocol via `@zenmux/rosetta-ai` converters (primary), rewrites the upstream path, and forwards it. On Rosetta request-translation failure the proxy tries `llm-bridge` for the same operation; if it succeeds the translated request is used, if both fail the original Rosetta error/behavior is preserved.
4. The upstream response (JSON or SSE) is translated back to the protocol the host spoke, and returned to OpenCode: Responses events on the Responses-facing session wire, chat completions when the host dispatched on the chat wire (aux/warming traffic on `/chat/completions`), so a chat host always receives a choice with `finish_reason` instead of Responses events its Chat decoder cannot finish. On Rosetta response/stream translation failure the proxy tries `llm-bridge` for the same operation (buffered SSE/JSON paths; live rosetta-stream failures that cannot be safely replayed fail closed with the existing explicit error).
5. If translation cannot faithfully represent required semantics, the proxy fails over to the next eligible candidate on stateless paths; on stamped/session paths a `ROSETTA_UNSUPPORTED_FEATURE` returns the same stamped, retryable envelope as an upstream model error (503 `modelselect_translation_retry`, `modelselect_kind: invalid-request`, never a latch) so the session `retry` hook walks to the next chain candidate, while a request no candidate can fix (empty or malformed) stays an explicit terminal error; it does not silently drop required content, tool calls, or terminal errors; the raw-reasoning exception is that reasoning content parts, reasoning summaries, and chat-source message `reasoning_content`/`reasoning` fields are dropped (not rejected) on every non-chat target, while chat keeps rejecting reasoning content parts and preserving summaries/message reasoning fields. Aux/warm calls (title, compaction, generate) have no retry hook: a translation failure there is remembered per session (`translationBlocked`) and the next aux resolve skips that pick instead of repeating the same failure. Validation (`ROSETTA_UNSUPPORTED_FEATURE`) covers the whole request document on both Responses- and chat-shaped bodies — content parts, input items (function calls preserved; reasoning summaries only on chat, raw reasoning content rejected on chat only, encrypted reasoning rejected except the Gemini thought-signature envelope on google, and hosted/custom call items rejected), tool definitions (hosted `web_search` preserved on chat/messages but rejected for google; other hosted/unknown definitions rejected), and forced hosted or `allowed_tools` `tool_choice` values where the target would coerce them to `auto`). Upstream SSE is split on CRLF/CR/LF block terminators, an unterminated buffer past the cap fails explicitly, and a malformed SSE chunk surfaces as a stream/translation error instead of vanishing.

6. **Auto-rosetta owns its upstream model errors (`block429` and the rest).** On a *stamped/session* rosetta request, a concrete upstream failure that `classifyStatelessFailure` treats as a model failure (usage limit, 401/403 auth, a removed 404 endpoint, 5xx, embedded error envelopes) is **not relayed** to OpenCode as a provider error. The proxy manages it inside itself: for dead-model signals the shared decision table names (a quota verdict, a 401/403 auth rejection — a 401 that says the wallet is empty is a limit, not auth; a 403 is `auth` unless the table found a refusal or request-shape cause) it latches the **concrete** model with the decision's kind and TTL (`onStatelessFailure` → `noteStatelessFailure` → `markFreeQuota`, not `modelselect/auto-rosetta`), records the failure, and returns a retryable modelselect error: 503 `modelselect_upstream_quota` for a 429, 503 `modelselect_upstream_retry` otherwise (**not** `upstream_error`/429/401), with the verdict stamped onto the envelope (`modelselect_kind`, plus `modelselect_ttl_ms`/`modelselect_per_model` when it latches, `modelselect_upstream_status` with the real upstream HTTP status, a redacted machine-code-only `modelselect_upstream_code` when the provider body carries one, and `modelselect_refusal_source` on a refusal). A 403 latches `auth` for 1h when the body carries credential/entitlement evidence (`CREDENTIAL_AUTH_RE`); other 403s stay retryable and non-latching, but their real status/code survive in the exclusion log (`upstream HTTP 403 (<code>)`) instead of appearing solely as an unnamed synthetic `503 transport`. The stamp is authoritative downstream: the `http.response` and `retry` hooks (`syntheticProxyInfoFromBody`/`syntheticProxyInfoFromError` in `plugin/src/v2.js`) record and arm under the stamped kind and never re-classify the synthetic wording — that wording ("upstream error …") would otherwise match the 503 exhaustion fingerprint and relabel a generic 403 `auth` (or a refusal) as a 12h `paid-limit`; the latch itself was already written by the proxy callback, so stamped decisions write no second latch. An unstamped synthetic envelope degrades to `transport`/`unknown` (no latch), never to quota. modelselect's own `retry` hook then `armFailover` + `forceFailoverRetry`, walking `chainAll`, skipping `tried`, and emitting the `[modelselect] chain failover — excluded N…` trace, so any host usage-limit or auth notification can only follow chain failover (terminal `no candidate left` / `no usable candidate left`), not precede it. An unclassified upstream 400 (including a model/endpoint mismatch such as a decisions-only model dispatched to chat/completions) is no longer terminal: it fails over to the next chain candidate with no latch and is reported clearly (`unknown` / `protocol-mismatch`), surfacing the real 400 only when the chain is exhausted. Only a provably request-owned malformed payload that no other candidate can fix stays terminal. **Stateless rosetta** already walks the chain inside the proxy and returns raw `lastFailure` only when no candidate remains. *Note:* this suppresses the proxy's forwarding of the provider error; a stream that already started as 200 can only be closed with an explicit terminal `error` event (item 7), not converted to a retryable status.

7. **Prompt preservation and explicit failures.** The incoming body's actual shape is honored: a chat-shaped body (aux/warming traffic on the chat wire path) keeps its `messages` prompt instead of being translated as Responses and emptied; an instructions-only request carries its text into `messages`, and a request with no conversation at all is refused locally (`ROSETTA_EMPTY_REQUEST`) rather than dispatched empty. A translated stream that ends without a terminal event (or throws) appends an explicit Responses `error` event instead of closing a silent 200, and the plain (untranslated) session relay appends a protocol-shaped terminal error when an SSE stream ends without one; an unparseable upstream body fails (`ROSETTA_INVALID_RESPONSE`) instead of being relayed untranslated, and a buffered stream without a terminal event is refused the same way. A 4xx only latches a model on explicit quota/limit wording: the proxy's generic `upstream_error` envelope is not a quota signal (5xx keeps the upstream-failure hint) and the shared decision table is the single authority for the verdict.

Supported target protocols: `chat` (OpenAI Chat Completions/openai-compatible), `messages` (Anthropic Messages), `google` (Gemini generateContent REST), and `responses` (passthrough). Unknown/unsupported target endpoints are skipped when resolving candidates for auto-rosetta.

Legacy anchors `auto-free-first`, `auto-go-first`, and `auto-small` keep their existing transport/fail-soft behavior. Auto-rosetta never uses native Google baseURL dispatch; it stays on the proxy so translation can occur.

Auto-rosetta hardening (session model is always `modelselect/auto-rosetta`): unlike protocol fail-soft for the other anchors, **failover for `auto-rosetta` never calls `ctx.session.switchModel` to move the session to a concrete pick** (the host-side switch reconciliation below may first restore the anchor, or as a last resort persist one candidate when the anchor cannot be restored). `forceFailoverRetry` treats a rosetta session as always virtual (`isRosettaVirtualId` → `isVirtual`, robust on turn 1 even if `event.model` is momentarily concrete or the virtual session set isn't populated yet), never falls into the explicit-model concrete switch branch, restores/keeps `modelselect/auto-rosetta`, and never deletes the `auto-origin` provenance. The virtual model's `api.id` is **not** rewritten to the concrete pick (always `auto-rosetta`; baseURL stays the proxy; `body.model` is rewritten per attempt to the upstream), so a host cannot re-resolve + persist the session on a concrete model. The chat failover report never prints `; using X` when `X` is itself in the excluded set (`formatFailoverSummary` → `no usable candidate left`), and a concrete model that the runtime inventory rejects isn't reported as the live pick. A host-side "OpenAI Chat stream ended without finish_reason" on a rosetta session is a wire mismatch, not a truncated upstream: the host must decode the proxy's Responses stream, so its Chat wording means the virtual `api` was not synced. The retry hook re-syncs it once (`+protocol-rosetta-resync`) instead of treating it as `invalid-output` and cascading through the chain on the same wrong wire. Sticky provenance is tag-accurate: `+rosetta-sticky` is appended only when a later turn reuses an ordinary rosetta resolve. A pick landed by failover (its `source` contains `+failover`, including `+fallback+failover`) keeps that provenance and is never tagged `+rosetta-sticky` on the following reuse turn.

## Host-side concrete switch reconciliation

A rosetta auto-origin can outlive the host session's virtual model: something
outside modelselect (for example OpenChamber's configured `fallbackModel`)
switches the session to a concrete ref while `auto-origin-<session>.json` still
names `auto-rosetta`. The rosetta branch of `forceFailoverRetry` never calls
`switchModel`, so a retry in that state re-resolves the chain and reports
`using <next>` while the host keeps dispatching the concrete ref. Evidence: a
session whose status said `opencode-go/beam-contributor` while every stored
attempt was `console-openrouter/openrouter/free` 429s (5 attempts, 66 failover
lines, one 12h latch on the ref that kept being dispatched).

Reconciliation runs only when a classified failure armed failover, once per
episode (`externalSwitchRecon`, cleared by the prompt hook):

1. The host model is concrete and the auto-origin records no matching
   `concrete` pick → restore `modelselect/<origin>` once; the retry then
   dispatches through the proxy and the normal chain walk applies.
2. If the restore fails, or the host switches back afterwards → persist ONE
   concrete switch to the next chain candidate with fail-soft provenance
   (`concrete` + `pendingReturn`); the next prompt returns to the anchor after
   a successful turn.
3. If neither can happen → request no retry and print no `using <ref>`; the
   error surfaces instead of the loop.

### Current flow schema (before this change)

```mermaid
flowchart TD
  R(["retry: classified failure armed"]):::opencode
  V{"rosetta auto-origin active?"}:::plugin
  P(["write virtual pick; event.decision.retry = true"]):::plugin
  L(["host retries the switched concrete ref again"]):::opencode
  R --> V
  V -->|yes| P
  V -->|no| P
  P --> L --> R

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
```

### Target flow schema (this change)

```mermaid
flowchart TD
  R(["retry: classified failure armed"]):::opencode
  V{"rosetta auto-origin active?"}:::plugin
  C{"host model concrete and not the recorded pick?"}:::changed
  G{"restore already attempted this episode?"}:::changed
  S(["switchModel back to modelselect/<origin>; retry via proxy"]):::changed
  K{"concrete switch already used?"}:::changed
  W(["switchModel once to next candidate; persist concrete + pendingReturn"]):::changed
  T(["no retry; report without using clause"]):::changed
  P(["write virtual pick; event.decision.retry = true"]):::plugin
  R --> V
  V -->|no| P
  V -->|yes| C
  C -->|no| P
  C -->|yes| G
  G -->|no| S
  G -->|yes| K
  K -->|no| W
  K -->|yes| T

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
  classDef changed fill:#ef4444,stroke:#991b1b,color:#ffffff;
```

## Specialized model-type virtual anchors (`auto-tts`, `auto-speech`, `auto-embedding`, `auto-music`, `auto-decision`, `auto-router`, `auto-tool-call`, `auto-image`, `auto-video`, `auto-transcription`)

Ten additional `modelselect/auto-*` anchors for non-chat model types, registered
alongside the legacy anchors (`plugin/src/v2.js` `VIRTUAL_MODELS`). Each maps to
a task type of the same name (kebab-case virtual id → task type: `auto-tool-call`
→ `tool-call`), which in turn declares a `model_types` gate in
`config/task-types.yaml`. The candidate universe is filtered by the model-type
compatibility gate so a chat model never answers a TTS/image/etc. request and
vice-versa.

Anchor → task type → model type gate:
- `auto-tts` → `tts` → `[tts]`
- `auto-speech` → `speech` → `[speech]`
- `auto-embedding` → `embedding` → `[embedding]`
- `auto-music` → `music` → `[music]`
- `auto-decision` → `decision` → `[decision]`
- `auto-router` → `router` → `[router]`
- `auto-tool-call` → `tool-call` → `[tool-call]`
- `auto-image` → `image` → `[image]`
- `auto-video` → `video` → `[video]`
- `auto-transcription` → `transcription` → `[transcription]`

### Model-type compatibility gate

`core/chain.js` `exclusionReason` compares the task entry's `model_types`
against the catalog row's `model_types` (normalized via
`core/catalog.js` `normalizeModelTypes`, which defaults unknown metadata to
`['text']`). A row whose normalized types share no element with the wanted
types is excluded as `model type mismatch`. The same gate runs in both the v2
registry chain and the v1 fallback chain, and the reason surfaces in the
failover/exclusion report and the Models tab.

### Dispatch mechanism

The virtual catalog entry's `type` (chat vs non-chat) decides the dispatch
path in `applyVirtualApi`:

- **Chat-typed anchors** (`auto-router`, `auto-tool-call`, plus the legacy
  `auto-free-first`/`auto-go-first`/`auto-small`/`auto-rosetta`) get an
  `@ai-sdk/*` package and dispatch through the localhost proxy on the
  OpenAI-style wire path, re-pointing `api.package` per turn to the live
  pick's protocol (chat/responses/messages/google). They follow the normal
  virtual dispatch serialization and failover rules.
- **Non-chat anchors** (`auto-tts`, `auto-speech`, `auto-embedding`,
  `auto-music`, `auto-image`, `auto-video`, `auto-transcription`) delete the
  `api` entry so the provider default protocol is restored, and rely on
  proxy pass-through paths for their native endpoints:
  `/embeddings`, `/audio/speech`, `/audio/transcriptions`, `/images/`,
  `/videos/`. The proxy forwards these without Responses/chat translation.
- **`auto-decision`** is non-chat too, but its entry's `settings.baseURL` is
  pinned to the systemone base (`https://opencode.ai/inference/systemone/v1`)
  and it dispatches natively there instead of through the proxy. Leaving a
  decision pick drops the override and returns to the proxy base.

`isPassthroughPath` (`plugin/src/proxy.js`) is the gate that keeps the proxy
from applying Responses/chat translation to these native endpoints; streaming
terminal injection is skipped on passthrough paths.

Legacy anchors keep their existing transport/fail-soft behavior; only
`auto-rosetta` translates. None of these anchors introduce voice input,
speech recognition or microphone capabilities — they are model-type metadata
and routing only.

## Virtual dispatch serialization

The virtual catalog entry is process-global: one `modelselect/<anchor>` model per
virtual id, whose `api` (URL path, body serializer, stream decoder) is rewritten
to the current pick's endpoint on every sync. Two sessions anchored on the same
virtual id with different wire protocols would therefore overwrite each other:
the loser resolves its route against the winner's protocol, gets
`ModelProtocolUnsupported`, and fail-softs off its own anchor for nothing.

`syncVirtualApiFor` takes a **per-virtual-id async mutex** and keeps the hold
until that session's next `http.request` — the point where the runner has
already resolved the route (URL + body + decoder) for the attempt. The
serialized window is `resolve → sync → dispatch`, exclusive per virtual id:

- The lock is **re-entrant per session**: prompt, context, aux (title /
  compaction / generate) and `http.request` belong to one turn and never block
  themselves; a session that already holds a different virtual id's lock
  releases it first.
- The holder releases on its own `http.request` (in `finally`, once the route
  is fixed), with an `http.response` backstop for a turn that never reaches the
  request hook, and on plugin `cleanup`.
- A hold that never dispatches (cancelled turn) is stolen after 15 s, so a
  wedged session can only slow a peer, never stop it.

Serializing the write is what keeps each session's dispatch on its own
protocol. Presenting one uniform protocol to OpenCode and translating in the
local proxy instead would change the dispatch contract for chat/messages/google
picks and is deliberately avoided; only `auto-rosetta` translates.

## Stateless protocol resolution

Stateless callers (OpenChamber Small Model, one-shot title/generate) have no
session and no routing headers, so the driver uses the virtual provider's
default `chat/completions` wire path. The proxy cannot switch a protocol
mid-flight: `resolveStatelessVirtualPick` resolves the `small-model` chain and
walks `chainAll` for the first candidate whose endpoint matches the incoming
path (`chat`, `messages`, `responses`, `google`). A top pick on a different
protocol is skipped in favour of a later chain candidate that can answer on
the wire path already chosen.

Every failure verdict comes from the shared decision table
(`core/failover.js` → `decideFailover`), the same one the session hooks use, so
the stateless proxy cannot drift from the session path: a bare 401 is an
`auth` latch exactly as in a session (a 401 whose body says the wallet is
empty latches as a limit instead, `paid-limit`/`exhausted`), quota latches carry the decision's own
TTL (`latch.ttlMs`, so a latch writer and its exclusion-log entry share one
TTL truth instead of re-deriving the window; the log's one-hour minimum window
still applies), and a refusal
or request-shape rejection retries without latching. Catalog misses
(including `Model unavailable: provider/model`) and bare 5xx transport errors
are the exceptions: the next candidate is tried without a quota latch. A 2xx
body is classified STRUCTURALLY only (a parsed error envelope, a terminal
refusal field/finish reason, or an SSE stream that ended without a terminal
event); a successful answer that merely mentions `content_filter`,
`"error": {` or `"refusal": null` in prose or code is relayed, never retried.
Refusals are gated by the serving OpenCode version: on `>=2.5.1` an explicit
content-filter finish/refusal result is authoritative (checked before
free-quota, paid-limit and invalid-request classification, never latching,
and requiring no refusal evidence text — evidence may be unavailable or
omitted), while prose on those servers never classifies as a refusal. Below
2.5.1, and when the version is unknown, the inferred structural/prose
indicators remain the compatibility fallback on the failure path only. The
session status records the resulting `refusalSource` (`explicit`/`inferred`)
with no response bodies; the `refusal` cause itself is in the failed-refs
ledger.
A truncated buffered stream is `invalid-output`: the next candidate is tried,
nothing latches, and the partial stream is never relayed as the answer.

The walk is bounded by the ranked chain itself, with a 32-attempt runaway
guard for a resolver that never reports exhaustion; the per-walk deadline
(110 s by default, below the smallest host generation budget) is the true
safety bound when attempts are slow. Each attempt gets a fair share of the
remaining deadline over the **fresh** candidates still untried, with a 5 s
per-attempt floor (capped by the 60 s per-attempt ceiling), so an early hung
candidate cannot spend the whole budget or dilute the share of healthy ones.
An upstream `Retry-After` is honored between candidates, capped by that deadline.
After a GLOBAL latch (the shared 429 backoff) the proxy re-consults the
resolver so the rest of the walk sees the updated availability instead of a
stale chain; that re-resolution is best-effort and fails open to the
established chain. Session-scoped requests stay at one attempt.

Three details keep that walk cheap and honest:

- **Sticky last upstream.** The proxy remembers, per virtual id, the upstream
  that answered the last stateless call. The next call starts from it while it
  is still in the resolved chain and not recently slow; if it fails, the walk
  resumes from the chain start (skipping refs already tried in this request).
  A warming call therefore costs one upstream request while the same model
  keeps working.
- **Fresh slow-ref exclusion.** A candidate abandoned by an attempt timeout is
  a hung transport, not a quota failure: no file, no hours, no rate-limit
  verdict. For two minutes (in-memory TTL, lazily expired) its ref is excluded
  from the primary walk and kept in a deferred tail after all fresh candidates;
  when the deadline is exhausted during the primary walk, the deferred tail is
  never started. The split is re-applied on every chain rebuild (global-latch
  re-consult and rate-limit retry extension), and `timedOutThisRequest`
  prevents a rate-limit retry from re-adding a ref that timed out in the same
  request.
- **Shared 429 backoff.** A 429 is the account's free-tier limit, not one
  model's quota: it writes ONE global latch (the legacy `'*'` entry) for 10
  minutes, so the whole free side backs off together and recovers together,
  instead of excluding each model for an hour. The model that triggered it
  stays in the latch detail. With `verbose`, the proxy also logs one line per
  upstream candidate (`stateless <virtual>: provider/model -> <status>
  <retry|terminal> · <body length>`), which is the evidence needed to confirm
  which limit actually fired. It logs the status, verdict and body length
  only — never a body snippet.

### Bounded wait-and-retry on chain exhaustion

When a chain exhausts with no surviving candidate (session `forceFailoverRetry`
or the stateless proxy walk), the plugin checks fresh `rate-limit` latches
before letting the error surface. A shared `'*'` 429 latch stores the concrete
trigger ref in its `detail` (e.g. `http 429 (orcarouter/deepseek/deepseek-v4-flash-free)`
or `stateless auto-small 429 (provider/model)`); per-model latches fall back to
their key. Only those trigger refs are retried — not the whole chain and not
other free models blocked by the shared latch.

`plugin/src/shared/rate-limit-retry.js` sorts them by latch `until` ascending
(rate-limit end order), sleeps sequentially until each expiry, and bounds the
**total** sleep with `rateLimitRetryBudgetMs` (default 10 min — the shared 429
window; `0` disables; plugin option `rateLimitRetryBudgetMs` /
`rate-limit-retry-budget-ms`). Each ref's full wait must fit the remaining
budget: planning stops there instead of truncating a sleep, so no model is
retried before its rate limit ends. Consumed latch keys are removed from
`free-quota.json` and the trigger refs from the session's `failed-refs.json`
ledger so they can actually be dispatched. The session path forces one retry per
queued ref via `forceFailoverRetry` (remaining refs consumed on subsequent
`retry` hooks in the same order); the stateless proxy extends its walk with
those refs and refreshes its walk deadline. At most one wait round per episode
/ request prevents a still-limited ref from looping.

### Manual model wait (`/modelselect wait`)

A separate, user-initiated path: it never touches the in-turn retry budget
above and the in-turn path never arms it. `/modelselect wait [ref] [duration]`
arms one wait per session (`wait stop` disarms; a new prompt, a manual model
switch or a disposed session also cancels it). The ref is strict when given;
without one the wait targets the session's actual model plus its resolved
chain (`waitChainFor`), so any free chain model satisfies it — an unknown
chain conservatively lets any latch block.

Scheduling is latch-driven, not sleep-driven: `waitBlockers` (pure, in
`plugin/src/shared/wait.js`) filters fresh latches for the target and
`nextWaitWakeAt` schedules the earliest expiry, clamped to the cap. The
duration argument is only that cap (default `waitMaxMs`, 12 h; a user value
is clamped to it), floored by a 5 s minimum wake so arming never fires in the
same tick. On wake:

- last turn ended in a **failover error** (`lastFailoverAt`, seeded by
  `emitFailoverReport` when `nextRef` is null — every terminal site) and a
  prompt is stored → the prompt is re-sent with `delivery: 'queue'` and the
  wait enters `restarting`;
- otherwise → the chat line `model available — resend to continue` and the
  wait goes idle.

`restarting` exits three ways: a fresh terminal failover re-arms it with the
**cap reset from that failure** (so a restart that dies again rides out the
next window; a 60 s backoff floor prevents a tight re-send loop when the
failure left no latch), a 10-min watchdog with no failure treats the restart
as successful and idles the wait, or a new user prompt cancels it (the
plugin's own queued restart is recognised via `autoResend` and does not
cancel). At the cap the wait gives up with the remaining blockers and idles.

State crosses the process boundary through two single-writer files in the
cache dir: `wait-<sessionID>.json` (plugin-published for the Work Status
row) and `wait-requests.json` (service-written arm/disarm requests, keyed by
session with a per-click nonce; the plugin polls it every 30 s and applies
each nonce once, and never writes it). The service's `wait-arm` control
records the click; the panel button is a plain toggle with the default cap.

### Model unavailable after protocol fail-soft

A protocol-mismatch retry can land on a concrete provider ref. If the host then
reports `Model unavailable: provider/model`, that is a runtime catalog miss, not
a wire-protocol mismatch and not quota exhaustion. Modelselect remembers the
concrete protocol target in `tried`, clears the one-shot protocol arm, restores
the `modelselect/auto-*` anchor, refreshes runtime inventory, and re-resolves
`chainAll`. `tried` refs are skipped, `catalog-miss.json` records the missing
ref, and the retry uses the next valid chain candidate. If no candidate
survives, the error surfaces; no quota latch is written. The pending auto-origin
is still restored on a later prompt. The same applies to the `http.response`
armed-failover path and the `retry` `classifyModelMissing` path.

### Failed-ref ledger across prompts

An episode's `tried` refs are cleared at every new prompt, but a persisted
per-session ledger (`<cacheDir>/failed-refs.json`, 12-minute TTL, 50 refs per
session, 200 sessions) survives so the same ranked chain is not re-walked and
the same exclusion report is not re-printed on every turn. `markTried` and
`recordFailureReason` write the ledger; `currentAvailability` merges fresh
entries into `availability.latched` so both chain builders skip them on the
first resolve of a new prompt. The ledger is best-effort (fail-open on read or
write) and is pruned on every read/write; only the TTL expires an entry, so a
recovered model can be retried within the same sitting. `free-quota.json` and
`catalog-miss.json` keep their longer windows. A stored session pick is
re-resolved when it is freshly latched (any per-model entry; the shared `'*'`
429 backoff only for a free-side pick), even on aux/warm requests, which have no
retry hook to move off a dead pick. Chat failure reports dedupe by
episode signature (session + sorted tried refs + reasons + next ref) instead
of the rendered line; the HTTP interception signature still resets per prompt.

### Exclusion log

`<cacheDir>/exclusion-log.json` is the bounded, redacted error evidence behind
an excluded model in the Models tab: per model ref, the first detection, the
window (at least one hour after the last event, or the quota latch's own
deadline when that is longer), a count and the last four events (source,
classified kind, HTTP status, redacted message and response body).
`core/exclusion-log.js` owns the format, merge and redaction; the plugin
records it from the `http.request` catalog-miss guard, the `http.response`
classifier and the `retry` hook. `GET /chain` reads it through the service and
attaches a fresh entry to each row by ref, together with the gate that
excluded the row, so the panel can open the detail and copy the log. The copied
log separates the retry deadline from the evidence-retention window: a
per-model latch is labeled `free-quota latch`, the account-wide 10-minute 429
backoff (`'*'`) is labeled `shared 429 backoff`, and both report the latch's own
`expires` / `retry in` plus a separate `evidence until` line. An unlatched
failure (`unknown`/`transport` with no latch) carries no `gate:` and reports
`evidence until` (the 1-hour log window) instead of a fake quota countdown.
Bodies are truncated to 2 KB and credentials are redacted before they are
persisted; the
file never holds a transcript.

## Local proxy request handling

`plugin/src/proxy.js` is the localhost endpoint the virtual provider dispatches
to. Session requests carry `x-modelselect-*` routing headers and are relayed to
the stamped pick; stateless requests are resolved and failed over inside the
proxy (see above). Its transport contract:

- **Request bodies.** JSON is inspected and rewritten; non-JSON is forwarded as
  bytes. `Content-Encoding: gzip` (or `x-gzip`) bodies are decoded with zlib
  before inspection or rewriting, capped at the request byte limit so a
  decompression bomb is rejected instead of allocated. Forwarding keeps one
  consistent contract: the outgoing body is gzip again,
  `content-encoding: gzip` is set deliberately and `content-length` is
  recomputed from exactly those bytes. Any other encoding (`br`, `deflate`, …)
  is rejected with 400 `modelselect_request_encoding`; a body that cannot be
  decoded is rejected with 400 `modelselect_request_decode` and never
  forwarded.
- **Prompt-cache prefix (OpenCode `>=2.3.2`).** Current and target are the same
  flow. On hosts at or above the floor (the version arrives as `ctx.app.version`
  and is passed to the proxy as `opencodeVersion`; unknown/below-floor versions
  skip capture entirely), a Responses body whose first `input` item is a
  `developer` message has that item captured once, before any rewrite. Every
  candidate attempt then restores it: byte-identical (deep-cloned) on the
  Responses passthrough, and spliced back as the target's leading
  developer/system slot after rosetta translation (`chat` first message,
  `messages` `system`, `google` `systemInstruction`). A captured prefix that
  no target shape can carry is never silently discarded: the candidate fails
  with `MODELSELECT_CACHE_PREFIX` (stateless walk continues to the next
  candidate; a session request answers 502). A landed fail-soft turn needs no
  extra state: the next turn's host prompt re-sends the same leading item and
  it is captured afresh. Gzip handling above carries no version gate of its
  own — `>=2.4.3` is simply the host release that starts sending gzip.
- **Header ownership.** Hop-by-hop and framing headers are dropped, and so are
  caller credentials: `authorization`, `proxy-authorization`, `cookie`,
  `cookie2`, `x-api-key`, `api-key` and credential-shaped names
  (`x-auth-token`, `x-goog-api-key`, …). Captured provider headers
  (`getUpstream(providerID)`) are applied after caller headers, so a caller
  header can never clobber them; when the provider supplies no
  `authorization`, the candidate provider's own token is attached via
  `getToken(providerID, endpointBasePath)`. A full allowlist is not possible because upstreams
  use arbitrary protocol headers, so the boundary is "credential-shaped names
  never pass".
- **Downstream abort.** One `AbortController` per downstream request aborts
  when the caller disconnects (premature `res` close or request error; a normal
  end does not abort). Every upstream `fetch` receives a signal derived from
  it, so a client abort cancels the in-flight upstream request and body (the
  SSE reader is cancelled, not merely unlocked) instead of leaving it running.
- **Timeouts.** Stateless attempts are bounded per attempt (60 s ceiling, 5 s
  floor on the fair share of the remaining walk deadline) and the whole
  failover walk by a deadline (110 s, kept below the host's Small Model
  generation budget so the proxy reports its own failure instead of being
  killed); both are named constants and only apply to the buffered stateless
  path. A candidate abandoned by the attempt timeout is not a quota failure:
  for the next two minutes it is excluded from the primary walk and deferred
  behind the fresh candidates, and that tail is not walked if the deadline
  runs out (see "Fresh slow-ref exclusion" above). Session traffic streams: it
  has no proxy-side timeout and is bounded by the host plus the
  downstream-abort link. The walk keeps its 32-attempt runaway guard semantics
  (the ranked chain is the real bound); the deadline is the true safety bound,
  and a `Retry-After` wait between candidates is capped by it.
- **Response buffering.** Stateless and translated responses are buffered.
  `collectUpstream` enforces a byte cap (50 MB): at the cap it cancels the
  upstream body and the attempt is classified as a failure (next candidate),
  never relayed partially as success. A buffered SSE stream must also carry a
  terminal event: one that ends without it is classified `invalid-output`,
  retries the next candidate and is never relayed as the answer. Streaming
  session responses are relayed with backpressure and are not buffered; the
  plain relay appends a protocol-shaped terminal error when an SSE stream ends
  without one, so a dead stream never closes like a successful empty answer. A
  chat stream that ends with `[DONE]` but never carried a finish reason counts
  as truncated: the bare `[DONE]` is withheld and replaced by that explicit
  error, because the host's Chat decoder would otherwise raise its own "ended
  without finish_reason" after the `[DONE]` had already been relayed.

## Runtime inventory and upstream resolution

Chain gates and the proxy resolve picks against ONE canonical provider form.
OpenCode's runtime prefixes console-connected external providers
(`console-openrouter`, `console-vercel-ai-gateway`, …) while the registry,
provider catalog and chain rows carry the bare catalog slug (`openrouter`,
…). `plugin/src/shared/provider-slug.js` canonicalizes the provider half of
every key the plugin compares — runtime-inventory sets, availability
provider maps, latch and failed-ref ledgers — so a ref written on either
side still matches.

Runtime inventory sources, in precedence order:

1. the live HTTP `GET /api/model` probe;
2. the persisted `runtime-inventory.json` snapshot when fresh (< 60s);
3. the in-process `ctx.model.list()` registry, merged **only into gaps** so
   a working HTTP inventory keeps precedence.

The in-process source exists for hosts where the HTTP probe cannot
authenticate (password-protected server on a dynamic port): the plugin runs
inside the server, so the registry is always reachable. It writes the same
snapshot file the chain gates read, refuses to overwrite a good snapshot
with an empty list, and is warmed at setup beside the HTTP refresh. When
inventory answers, a ref the runtime does not serve is excluded as
`not in runtime inventory` before dispatch; only a host where no source
answers keeps the fail-open chain (an unserved pick can then still fail the
stamped request with `no upstream for provider '…'`).

The proxy's upstream map is captured from the provider registry
(`editor.list()` — every provider the host knows, including console-externals with their own baseURL/headers/org ids), with the engine-provider
fallbacks as before. `upstreamFor(providerID)` tries both id forms
(`openrouter` ↔ `console-openrouter`) in both maps, so a cross-provider
pick (e.g. a Rosetta sticky upstream) forwards instead of failing hard
regardless of which side was captured first. When both forms are captured,
the console-connected runtime entry wins over the bare catalog slug: the
host prefixes console providers with `console-`, a bare slug is not
configured, and it rejects the OpenCode key. `tokenForProvider` follows the
same preference and falls back to the OpenCode API key (the `opencode`
auth.json entry) for a console provider that has no key of its own.

Console-connected partner models reach their upstream through the custom
inference route (`/inference/custom/<conn_id>`, published per model in
`endpoint_paths`). `custom` is a route label in `endpoints`, never a wire
protocol: maintenance publishes it under the provider-scoped ref in `endpoints`
(`<provider>/<model>`) and the actual wire contract in `protocol`, so a partner
id shared with an engine model never inherits the engine's protocol, and
`endpointFor`/`protocolFor` check the provider-scoped key before the historical
bare-id key. On that route the partner's own
auth.json entry is skipped and the request authenticates with the OpenCode
console credential (`resolveToken`: Zen, then Go); direct upstreams keep
using the partner entry.

## Endpoint (route) vs wire protocol

`data/model-config.json` carries three parallel maps: `endpoints` (route
label), `endpoint_paths` (provider-relative base) and `protocol` (wire
contract: `chat`, `responses`, `messages`, `google`, `systemone` or
`decisions`). `custom` is the Console partner route
(`/inference/custom/<conn_id>`), never a protocol. `protocolFor` resolves
the wire format the same way `endpointFor` resolves the route
(provider-scoped key → bare id → normalized basename) and defaults to
`null`, never `chat`.

- Rosetta eligibility (`rosettaTarget`, shared by `resolveModel`,
  `resolveStatelessVirtualPick` and the `http.request` guard) uses
  `protocolFor(...) ?? endpointFor(...)`, with the provider-default `chat`
  only when neither is known: a `custom` model with `protocol: chat` is
  translatable, while `decisions`, `systemone`, a `custom` route without a
  declared protocol, and unknown are excluded with an
  `unsupported protocol (...)` reason.
- The routing chain gates variants on protocol
  (`protocol incompatible (<protocol>)`), so a decisions model never joins
  a chat/responses dispatch path; `endpointRoutable` likewise rejects
  `decisions`/`systemone` even on the custom route.
- `http.request` stamps the declared protocol as `x-modelselect-protocol`
  alongside `x-modelselect-endpoint` (the route label) and
  `x-modelselect-endpoint-path`. The proxy uses that declared protocol for
  translation even on `/inference/custom/<conn_id>` (a `custom`-route chat
  partner translates Responses → `/chat/completions` on its partner base); an
  undeclared `custom` route or a passthrough-only protocol
  (`decisions`/`systemone`) forwards the body unchanged.

## Effective model limits behind routing aliases

A pick row keeps the identity the chain resolved (an alias such as
`provider/modello:free` or a virtual `modelselect/auto-*` anchor), but the
token limits used for budget gates and status are the EFFECTIVE model's:
the concrete model the alias resolves to. Since OpenChamber 2.9.0 the host
context meter reads the effective model behind a routing alias, and the
extension follows the same rule so its own context/completion-limit
decisions agree with the header.

Resolution precedence for one ref (`core/catalog.js` `effectiveLimit`,
vendored into the plugin):

1. gateway model list values for the concrete model (`ctx.model.list()`
   entries while the process lives, else the `runtime-inventory.json`
   snapshot), reading `context_length` and `max_completion_tokens` as well as
   `limit`/flat `context`/`output` boxes;
2. the local provider inventory (`data/model-registry-v2.json`, flattened
   into catalog rows by `core/catalog.js`), matched
   through `canonicalModel` so a tier/effort suffix (`:free`, `-high`, …)
   resolves to the same concrete model — the labeled fallback when the
   gateway omits both fields;
3. when neither layer answers: no limit at all (fail open) — the context
   gate is skipped and the status row shows no effective limit. Virtual
   anchor entries always carry a `limit` (the host schema requires it and
   compaction reads `limit.input`): the gateway-derived window when
   published, else the unknown box `{context: 0, output: 0}` refined per
   turn to the picked model's effective limit. There are no hard-coded
   2,000,000/128,000 virtual limits, and a gateway catalog miss is recorded
   in `catalog-miss.json` (`source: gateway-limits`).

The resolved limits are written to the status file as
`limits: { context, output, source }` (`source` = `gateway|catalog|fallback`
or null) and shown in the Model row's tooltip beside the caps note. The
row's value stays the alias identity, so the user still sees what was
chosen. Chain gating receives the same context need in both the v2 registry
chain and the v1 fallback chain (`contextNeed: tokenBudget`).

## Failover sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as OpenCode session
  participant P as Plugin
  participant C as Chain resolver
  participant X as Zen/Go upstream
  participant F as status-SESSION.json
  participant E as Extension

  rect rgb(219,234,254)
  Note over U,E: Turn 1 - first failover
  U->>P: turn on virtual anchor
  P->>C: resolve candidate
  C-->>P: opencode/flint-40b-free
  P->>X: dispatch flint
  X-->>P: 429 rate-limited
  P->>C: arm failover; tried=[flint]
  P->>C: resolve next
  C-->>P: opencode-go/beam-free
  P->>X: dispatch beam-free (Go)
  X-->>P: 200 OK
  P->>F: write pick + source
  P-->>U: response
  E->>F: read status for Work Status
  Note right of P: excluded 1: flint (rate-limited); using opencode-go/beam-free
  end

  rect rgb(220,252,231)
  Note over U,E: Turn 2
  U->>P: next turn
  P->>C: resolve; skip latched flint
  C-->>P: console-openrouter/openrouter/free
  P->>X: dispatch openrouter/free
  X-->>P: paid-limit
  P->>C: arm failover; tried=[flint, openrouter/free]
  P->>C: resolve next
  C-->>P: opencode/big-pickle
  P->>X: dispatch big-pickle
  X-->>P: 200 OK
  P->>F: write pick + source
  Note right of P: excluded 2: flint (rate-limited), openrouter/free (paid-limit); using opencode/big-pickle
  end

  rect rgb(254,243,199)
  Note over U,E: Turn 3
  U->>P: next turn
  P->>C: resolve; skip latched refs
  C-->>P: opencode/big-pickle
  P->>X: dispatch big-pickle
  X-->>P: paid-limit
  P->>C: arm failover; tried=[flint, openrouter/free, big-pickle]
  P->>C: resolve next
  C-->>P: opencode-go/beam-free
  P->>X: dispatch beam-free (Go)
  X-->>P: 200 OK
  P->>F: write pick + source
  Note right of P: excluded 3; using opencode-go/beam-free
  end

  rect rgb(253,230,138)
  Note over U,E: Turn 4 - last log
  U->>P: next turn
  P->>C: resolve; skip latched refs
  C-->>P: opencode/beam-free
  P->>X: dispatch beam-free (Zen)
  X-->>P: 200 OK
  P->>F: write pick + source
  Note right of P: same 3 excluded; final provider variant is opencode/beam-free
  end
```

## Target flow (proposed: routing-flow-fluid-failover)

Evidence markers:
- Current behavior: a landed protocol fail-soft sets `pendingReturn`; the next prompt restores the anchor when that landed turn recorded no failure. A landed turn that DID fail keeps its provenance (`origin`, `concrete`, `failed`) so a later turn — or a failover arm — can still return to `modelselect/<origin>`; only a genuine return or a user takeover clears it.
- Current gap: exhaustive chain not guaranteed by cap (`plugin/src/v2.js:254,1565-1573`).
- Current gap: `fallbackModel` can be selected by `resolveModel` before runtime
  exhaustion (`plugin/src/shared/select.js:847,901,1031-1035`).
- Observed evidence: beam-free variant flipped from Go to Zen with same excluded refs
  (user logs, turns 3/4, and new logs turns 1/2).
- Proposed: unified decision table in shared/core; status writes on every resolved pick.

```mermaid
flowchart TD
  subgraph Legend["Legend / placement"]
    L1["OpenCode engine"]:::opencode
    L2["Plugin routing owner"]:::plugin
    L3["Extension config/observer"]:::extension
    L4["OpenChamber UI"]:::openchamber
    L5["Changed/new in proposal"]:::changed
  end

  S([Start: session model is auto-free-first or auto-go-first]):::opencode
  Restore{"Pending auto-origin return or successful fail-soft restore?"}:::plugin
  Mark(["Mark session virtual; pin free-first or go-first"]):::plugin
  Resolve(["Resolve model; re-rank same-model variants on refresh"]):::changed
  LatchCheck{"Fresh latch for candidate? free 12h / shared 429 10m / auth 1h / paid-limit"}:::changed
  WriteStatus(["Write status on every resolved pick change"]):::changed
  Stamp(["http.request stamps x-modelselect-* + body.model"]):::plugin
  ReqGuard{"Inventory/catalog miss before dispatch?"}:::changed
  Proxy(["Proxy forwards to Zen/Go base"]):::plugin
  OkCheck{"Response OK?"}:::plugin
  RestoreAnchor(["If soft-landed: restore anchor next prompt boundary"]):::changed
  Classify(["Unified failover decision table"]):::changed
  ProtoCheck{"Protocol mismatch?"}:::plugin
  Failsoft(["Re-sync API; try switchModel fail-soft; retry"]):::changed
  LandedCheck{"Fail-soft landed on real model?"}:::plugin
  ArmedCheck{"Retry armed, within TTL, attempts left?"}:::plugin
  ExhaustCheck{"Eligible chain exhausted?"}:::changed
  Failover(["Record reason; re-resolve past tried refs"]):::changed
  Terminal(["Terminal/degraded report: bound failed or no usable candidate"]):::changed
  Fallback(["Select fallbackModel only if policy allows"]):::changed

  View(["OpenChamber Work Status polls /status"]):::openchamber

  S --> Restore
  Restore -->|Yes| Mark
  Restore -->|No| Mark
  Mark --> Resolve --> LatchCheck
  LatchCheck -->|Yes| Resolve
  LatchCheck -->|No| WriteStatus --> Stamp --> ReqGuard
  ReqGuard -->|Yes, re-resolve no latch| Resolve
  ReqGuard -->|No| Proxy --> OkCheck
  OkCheck -->|Yes| RestoreAnchor --> View
  OkCheck -->|No| Classify --> ProtoCheck
  ProtoCheck -->|Yes| Failsoft --> LandedCheck
  LandedCheck -->|Yes| ArmedCheck
  LandedCheck -->|No, stay virtual| ArmedCheck
  ProtoCheck -->|No| ArmedCheck
  ArmedCheck -->|No, cap/TTL/bound failed| Terminal --> View
  ArmedCheck -->|Yes| ExhaustCheck
  ExhaustCheck -->|Yes, fallback policy| Fallback --> View
  ExhaustCheck -->|Yes, terminal policy| Terminal --> View
  ExhaustCheck -->|No| Failover --> Resolve

  classDef opencode fill:#f59e0b,stroke:#92400e,color:#1f1300;
  classDef plugin fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;
  classDef extension fill:#22c55e,stroke:#15803d,color:#052e16;
  classDef openchamber fill:#06b6d4,stroke:#0e7490,color:#083344;
  classDef changed fill:#ef4444,stroke:#991b1b,color:#ffffff;
```

## Status of an auto session

Every routed turn writes `status-<sessionID>.json` with the concrete pick and
`anchor` (`modelselect/auto-*` while the session stays virtual, null after a
protocol fail-soft). The extension reads the session the host names on
`GET /status` (`sessionId`, OpenChamber >= 2.9; newest pick otherwise) and,
when `anchor` is `auto-free-first`, `auto-go-first` or `auto-rosetta`, draws the
chain from the first candidate to the used model in reverse. `auto-small` is
not a chat anchor and gets no chain. The anchor is display provenance only: it
feeds no routing decision.

## Documentation sync

When changing routing, failover, protocol handling, provider ownership, or the
plugin/extension boundary, update this document in the same change. Also keep
`AGENTS.md`, `README.md`, plugin/extension README files, and OpenSpec rules
aligned with the updated flow. OpenSpec changes that affect this flow must include
a task to update this document.
EOF
## Decision-classifier routing hint (optional, default off)

- Config switch: `decisionHint` (boolean, default false) plus `decisionHintTimeoutMs` (default 800ms).
- Capability gate: OpenCode >= 2.4.6 (`opencodeVersion`) or `capabilityDecisionClassify`.
- Fires only when local routing is ambiguous (generic task type) and no explicit `taskType`/agent-task-map pick exists.
- Constrains output to known task-type ids; invalid/unknown/timed-out answers are ignored (fail-soft).
- Records hint source as `decision` in status/debug; no prompt/response bodies are stored.

## Recorder (provisional scores)

The recorder is a manual, commands-only tool (`/modelselect recorder start|pick|list|status|done`) for capturing how a single model actually behaves in a real session and producing a provisional score draft. It has **no virtual anchor**: it records the model actually dispatched, never routes through `auto-*`.

- `recorder start` lists candidate refs (routable models); `recorder pick <N|ref>` selects one and starts the ledger for that session.
- `recorder list` shows candidates and the active recording; `recorder status` shows event count and file paths.
- `recorder done [notes]` computes and writes the draft proposal, then clears the ledger.

Files (under the plugin cache dir):
- Ledger: `<cacheDir>/recorder-<session>.json` — `{ ref, startedAt, events[] }`, capped at 200 events.
- Proposal: `<cacheDir>/recorder-proposal-<session>.yaml` — provisional scores keyed by `model_scores.<ref>`.

Provisional semantics: the draft carries `provisional: true`, `sampleSize`, `confidence` (low <5, medium <20, high otherwise), and per-field scores derived from observed events (success rate, latency, failure rate). The proposal is **never auto-applied** to `config/model-scores.yaml`. It requires secondary-source verification before any score is adopted. The proposal YAML is annotated accordingly.

## Recorder proposal transport (`recorder done --issue`)

The recorder captures how a single model behaves in a real session and writes a
provisional draft. `recorder done --issue` transports that draft as a GitHub
issue for owner approval:

- Creates (or updates) an issue titled `recorder-proposal: <model>` whose body
  carries the marker `<!-- modelselect-recorder-proposal:v1 -->` and the
  proposal's sha256, labeled `recorder-proposal`.
- Approval happens only through an owner-only comment
  `/approve recorder <sha256>`. The sha256 must match the current issue body;
  editing the body invalidates the approval.
- On approval, the repo-local workflow `.github/workflows/recorder-proposals.yml`
  opens or updates the PR `recorder-proposal-<n>` containing PROVISIONAL scores
  with a secondary-source citation requirement. It never pushes to main.
- `gh` auth comes from the user's local login; no token is stored in the plugin.
