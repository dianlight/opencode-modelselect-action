'use strict';

/**
 * v2 entrypoint (loaded from package root `/index.js`; v2 ignores `main`).
 * Plain `{ id, setup }` object — `Plugin.define()` is only a type helper,
 * so zero dependencies are needed.
 *
 * Model routing verified against @opencode/plugin 2.0.x + @opencode/schema:
 * - `SessionRequest.model` is `Model.Ref = { id, providerID, variant? }`
 *   (note: `id`, not `modelID`). The session stays on its virtual anchor
 *   for its whole life: `event.model` is never mutated to a real pick
 *   (that would dispatch past the proxy on the wrong driver) and
 *   `ctx.session.switchModel` is never called for ordinary routing — the
 *   picker choice IS the route and it never moves. The sole exception is
 *   the protocol fail-soft: it lands on a real model to rescue that turn
 *   and records the `auto-*` origin so the NEXT turn returns to it.
 * - Only the `context` (agent loop) hook is routed. `title`/`compaction`/
 *   `generate` requests intentionally keep their own models so cheap
 *   auxiliary calls stay cheap.
 * - The chat-visible announce line (`announce` option, default `switch`)
 *   is delivered in the `prompt` hook through `ctx.session.synthetic` (a
 *   chat message with no model turn); the prompt text is only the fallback
 *   when the host rejects synthetic messages (v2 `PromptInput.Prompt =
 *   { text, files?, agents?, skills? }`). The prompt hook event
 *   carries no `agent` field — the agent tag is read from prompt mentions.
 * - Routing switch = the virtual model; router sync = its own toggle: both
 *   hooks first sync OpenChamber's `routing.json` (shared
 *   `./shared/routing.js`, best-effort — a machine without
 *   `~/.config/openchamber` is a silent no-op) unless the router-sync
 *   switch is off (`<cacheDir>/routing-sync.json`, default on), then only
 *   sessions on a `modelselect` virtual model route/announce — any other
 *   model is the user's hands-off choice (no announce or status — the
 *   session model is never switched anymore). The plugin no longer depends on OpenChamber: routing.json is only kept in
 *   sync so an installed OpenChamber follows along.
 * - Free-tier fail-soft (`http.response` + `retry` hooks): Zen publishes
 *   no free-quota endpoint (anomalyco/opencode#18648), so exhaustion is
 *   detected from the real failed request — no dummy probe. A free-side
 *   `primary` response matching the fingerprints in `./shared/
 *   freequota.js` registers a PER-MODEL latch (`.opencode/.modelselect-
 *   cache/free-quota.json`): spent quota uses 12h, transient rate
 *   limiting uses 1h, and only the failing model is suspended — its
 *   siblings keep routing free. Routing sync + `resolveModel` then prefer
 *   `go` for tasks on that model, and a failing VIRTUAL session arms a
 *   forced retry: the whole chain is re-resolved, skipping every ref that
 *   session already failed on, preferring another provider and then free
 *   models, until one works or every candidate is exhausted. The retried
 *   dispatch re-resolves through the same routing headers — the session
 *   model itself never moves. The latch expires after its first-detection
 *   window (never extended), allowing a new check; non-virtual sessions
 *   and `suggestOnly` still latch + resync routing (while the router sync
 *   is on) but never arm the retry.
 * - Host detection (`./shared/host.js`): explicit `openchamber` option →
 *   `MODELSELECT_OPENCHAMBER` env → extension-written session map →
 *   standalone. Display/status only (`/modelselect`); per-turn routing
 *   keys off `event.model` directly and the virtual model registers in
 *   every host.
 * - Virtual provider `modelselect` (every host): a single provider owned
 *   by this plugin with one model per `autoPreference` —
 *   `modelselect/auto-free-first` pins free-first, `modelselect/auto-go-
 *   first` pins go-first — THE routing switch (the on/off/auto modes are
 *   gone): a session on either is routed every turn, any other model is
 *   hands-off. The provider's baseURL points at a localhost proxy started
 *   in `setup` (see `./proxy.js`), which forwards each request to the
 *   provider origin using the model's catalog-published endpoint base path
 *   — THAT is what routes, because the dispatch endpoint stays pinned to
 *   the session provider and model paths differ by protocol and tier. The
 *   session always stays on its virtual anchor (the
 *   model picker IS the switch) while the `http.request` hook stamps the
 *   resolved pick into routing headers + body per physical attempt. There
 *   are no anchor hops for ordinary routing: every pick, whatever its
 *   provider, flows through the same proxy. Any classified limit on a
 *   virtual session arms the failover cascade without moving the session;
 *   each armed retry re-resolves through the same headers, where the fresh
 *   latch and tried history steer to the next candidate. The one exception
 *   is the protocol fail-soft below, which records its `auto-*` origin so
 *   the next user turn returns to that anchor.
 * - Thinking level: the two virtual models register the six config
 *   think levels (`default|minimal|low|medium|high|xhigh`) as picker
 *   variants, and the per-turn task `think` hint syncs onto the virtual
 *   entry's `settings.reasoningEffort` + `body.reasoning_effort`
 *   (same wanted-state pattern as the protocol `api` patch). The task
 *   hint is therefore the dispatch default; a manual variant on the
 *   session ref wins because the host's `withVariant` merges variant
 *   settings/body OVER the model's per dispatch, and `default` maps to
 *   no overlay — so picking `default` = follow the task hint. Effort
 *   fields ride the body untouched through the `http.request` rewrite
 *   and the proxy (both only touch `body.model`).
 * - `/modelselect` chat command (`ctx.command.transform`): no argument
 *   prints router-sync state + host + last pick; `sync on|off` writes the
 *   router-sync switch via `shared/status.js writeRoutingSync`. Output
 *   prefers `ctx.session.synthetic`
 *   (no model turn) with `ctx.session.prompt` as fallback.
 *
 * v2-only: the v1 `server()` entry was removed — this package now requires
 * OpenCode v2.
 */

const path = require('node:path');
const fs = require('node:fs');
const { detectRepoSignals } = require('./shared/detect');
const { normalizeThink, toWireEffort } = require('./shared/core/lookup');
const { indexCatalog, effectiveLimit } = require('./shared/core/catalog');
const { refineTaskTypeWithDecision, decisionLabel } = require('./shared/decision-refine');
const {
  resolveWithHistory,
  shouldRemember,
  continuationState,
  lastAssistantSnippet,
  truncate,
} = require('./shared/continuation');
const { normalizeOptions, resolveModel, splitModelRef, endpointFor, protocolFor, endpointPathFor, rosettaTarget, formatAnnounce, formatFallbackSummary, formatFailoverSummary, usageNote, shouldAnnounce, loadConfig, loadCatalogFor, loadRegistryFor, collectMedia, detectMediaFromFiles, detectMediaFromParts } = require('./shared/select');
const { nextCandidate, normalizeRef, hasKey } = require('./shared/core/chain');
const { decideFailover, decideIntercept, mergeFailureReason } = require('./shared/core/failover');
const { readRoutingSync, writeRoutingSync, writeStatus, statusFile, readAutoOrigin, writeAutoOrigin, clearAutoOrigin, readModelselectDisabled, writeModelselectDisabled, clearModelselectDisabled } = require('./shared/status');
const { resolveHost, sessionMapHit, sessionMapAnyHit, SESSION_MAP_FILE, SESSION_MAP_TTL_MS } = require('./shared/host');
const { syncRouting } = require('./shared/routing');
const { createRoutingIo } = require('./shared/routing-io');
const {
  classifyFreeFailure,
  isFreeModelRef,
  isFreeQuotaFresh,
  isProtocolMismatch,
  markFreeQuota,
  mismatchHaystack,
  readFreeQuota,
  readModelTable,
} = require('./shared/freequota');
const { unmarkFailedRef } = require('./shared/failed-refs');
const { waitAndPlanRateLimitRetries, DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS } = require('./shared/rate-limit-retry');
const {
  DEFAULT_WAIT_MAX_MS,
  readWaitRequests,
  writeWaitState,
  clearWaitState,
  parseWaitDuration,
  waitBlockers,
  nextWaitWakeAt,
  formatWaitBlockers,
} = require('./shared/wait');
const { liveAvailability, normalizeInventory } = require('./shared/live-catalog');
const {
  freshInventoryKeys,
  inventoryKeySet,
  refreshRuntimeInventory,
  writeRuntimeInventory,
  readCatalogMisses,
  readRuntimeInventory,
  recordModelMiss,
  clearModelMiss,
} = require('./shared/runtime-catalog');
const { canonicalProviderID, canonicalRef } = require('./shared/provider-slug');
const { classifyModelMissing, latchEntries, latchKeyApplies, freeQuotaFresh } = require('./shared/core/free-quota');
const { readFailedRefs, readFailedRefKeys, recordFailedRef } = require('./shared/failed-refs');
const { recordExclusion } = require('./shared/exclusion-log');
const { unscoredRoutableModels } = require('./shared/unscored');
const { versionAtLeast } = require('./shared/version-check');
const { startLedger, appendEvent, readLedger, clearLedger, computeDraft, writeDraft, ledgerPath } = require('./shared/recorder-ledger');
const { buildIssueBody } = require('./shared/recorder-issue');

const { startProxy, HEADER_PROVIDER, HEADER_MODEL, HEADER_ENDPOINT, HEADER_ENDPOINT_PATH, HEADER_PROTOCOL, HEADER_VIRTUAL, safeEndpointBasePath } = require('./proxy');
const rosetta = require('./shared/rosetta-translate');
const { resolveToken, authFileCandidates, keyFromEntry, tokenForProvider: sharedTokenForProvider } = require('./shared/auth');
const { refreshUsageLimits, readUsageLimits } = require('./shared/usage');

const ID = 'modelselect';
// Single virtual provider: `modelselect` owns one model per
// `autoPreference` (`auto-free-first` pins free-first, `auto-go-first`
// pins go-first, `auto-small` follows the configured preference but always
// resolves the `small-model` task chain). The provider's baseURL points at a
// localhost proxy started by this plugin, which forwards each request to the
// real Zen/Go base — the dispatch endpoint stays pinned to the session
// provider by design, so the virtual provider IS its own endpoint
// (live-verified: `opencode` and `opencode-go` use different bases, so no
// static driver could cover both). Selecting any of them routes every turn
// without persisting the real pick; the session stays virtual apart from the
// one-turn protocol fail-soft, whose recorded origin restores this anchor on
// the next turn.
const VIRTUAL_PROVIDER = 'modelselect';
const VIRTUAL_FREE = 'auto-free-first';
const VIRTUAL_GO = 'auto-go-first';
const VIRTUAL_SMALL = 'auto-small';
const VIRTUAL_ROSETTA = 'auto-rosetta';
const VIRTUAL_TTS = 'auto-tts';
const VIRTUAL_SPEECH = 'auto-speech';
const VIRTUAL_EMBEDDING = 'auto-embedding';
const VIRTUAL_MUSIC = 'auto-music';
const VIRTUAL_DECISION = 'auto-decision';
const VIRTUAL_ROUTER = 'auto-router';
const VIRTUAL_TOOL_CALL = 'auto-tool-call';
const VIRTUAL_IMAGE = 'auto-image';
const VIRTUAL_VIDEO = 'auto-video';
const VIRTUAL_TRANSCRIPTION = 'auto-transcription';
const VIRTUAL_MODELS = [VIRTUAL_FREE, VIRTUAL_GO, VIRTUAL_SMALL, VIRTUAL_ROSETTA,
  VIRTUAL_TTS, VIRTUAL_SPEECH, VIRTUAL_EMBEDDING, VIRTUAL_MUSIC, VIRTUAL_DECISION,
  VIRTUAL_ROUTER, VIRTUAL_TOOL_CALL, VIRTUAL_IMAGE, VIRTUAL_VIDEO, VIRTUAL_TRANSCRIPTION];
const VIRTUAL_REF = `${VIRTUAL_PROVIDER}/${VIRTUAL_FREE}`;
// The six reasoning-effort levels from config/task-types.yaml, offered as
// picker variants on both virtual models. `default` carries no overlay (the
// host maps variant "default" to no merge), the rest overlay the clamped wire
// effort onto the outgoing request — `settings` for the driver-normalized
// spell and the raw `body` key as the guaranteed passthrough (both converge
// to the same `reasoning_effort` field on the chat protocol the virtual
// models dispatch with, so applying both is idempotent). The upstream only
// accepts `none`/`low`/`medium`/`high`: `xhigh` clamps to `high`, `minimal`
// clamps to `low` (see `toWireEffort`).
const THINK_VARIANTS = ['default', 'minimal', 'low', 'medium', 'high', 'xhigh'];
// Live-captured upstream bases, refreshed on every catalog materialize.
// Hardcoded fallbacks are the live-verified Zen/Go inference bases.
const FALLBACK_UPSTREAM = {
  opencode: { baseURL: 'https://opencode.ai/inference/openai/v1' },
  'opencode-go': { baseURL: 'https://opencode.ai/inference/go/openai/v1' },
};
// Wire-protocol token (config `endpoints` map) → AI SDK package. The
// catalog model's `api` drives OpenCode's route selection — URL path, body
// serializer and stream decoder all come from it — so pointing the virtual
// `auto` entry's `api` at the pick's protocol puts /responses-only picks
// (e.g. muse-spark-1.3-*, GPT-6 Luna) on the right Zen endpoint instead of
// inheriting the provider default chat/completions, which those models
// reject with ModelProtocolUnsupported. `google` additionally overrides
// the entry's `settings.baseURL` to the catalog-published Google root
// plus `/v1beta` (`:generateContent` dispatches natively outside the
// proxy; the driver appends only `/models/<id>:...`). Unknown/absent tokens
// (`systemone`, unmapped) keep the provider default — and the resolver
// filters them out beforehand (see select.js `endpointRoutable`).
const ENDPOINT_PACKAGES = {
  responses: '@ai-sdk/openai',
  messages: '@ai-sdk/anthropic',
  chat: '@ai-sdk/openai-compatible',
  google: '@ai-sdk/google',
  // Console partner route: the live catalog model's own package wins when it
  // is an @ai-sdk one; this is the OpenAI-compatible fallback the custom
  // route speaks.
  custom: '@ai-sdk/openai-compatible',
};

/** True for the Console partner inference route (`/inference/custom/<conn_id>`). */
function isCustomEndpointPath(value) {
  const raw = String(value ?? '').trim();
  return raw === '/inference/custom' || raw.startsWith('/inference/custom/');
}

// `session.http.request` gained the response surface in OpenCode 2.4.4. Below
// that floor (or with no version on the context) the branch is disabled and
// the normal proxy routing path runs unchanged. The same `ctx.app.version`
// reaches bundled, external/shared, and standalone servers, so one floor
// covers every placement.
const HOOK_RESPONSE_FLOOR = '2.4.4';

/** Classify the hook response surface: answer, decline, or unusable. */
function interceptOutcome(event) {
  const response = event ? event.response : null;
  if (response == null) return 'decline';
  if (typeof response === 'object' && typeof response.status === 'number') return 'answer';
  return 'error';
}

// The wire path the driver already chose for a stateless request. The proxy
// cannot change a protocol mid-flight, so a no-session fallback must resolve
// a pick that speaks the same protocol; otherwise it walks the chain.
function protocolFromRequestPath(pathname) {
  const p = String(pathname ?? '');
  if (/\/responses\/?$/.test(p)) return 'responses';
  if (/\/messages\/?$/.test(p)) return 'messages';
  if (/\/chat\/completions\/?$/.test(p)) return 'chat';
  if (/\/v1beta\//.test(p)) return 'google';
  return null;
}

function protocolMatches(endpoint, expected) {
  if (!expected) return true;
  const actual = String(endpoint ?? '').trim().toLowerCase() || 'chat';
  return actual === expected;
}

/**
 * Legacy Google-root derivation for cached configs without endpoint_paths.
 * Current catalogs may publish a different route (for example, Go Gemini
 * uses `/inference/go/google`), so endpointBaseURLFor is preferred.
 * Both return the root WITHOUT the `/v1beta` suffix; the caller appends
 * it (the `@ai-sdk/google` driver appends only `/models/<id>:...`, so a
 * root without `/v1beta` dispatches to a path that 404s — live-verified).
 */
function googleBaseFor(upstreamBaseURL) {
  const b = String(upstreamBaseURL ?? '').replace(/\/+$/, '');
  if (b.endsWith('/openai/v1')) return b.slice(0, -'/openai/v1'.length) + '/google';
  return null;
}

/**
 * Google dispatch root: origin + provider-relative endpoint path + the
 * `/v1beta` the `@ai-sdk/google` driver does NOT append itself (it adds
 * only `/models/<id>:generateContent`). Returns null when no root is
 * derivable. Idempotent when the path already ends in `/v1beta`.
 */
function googleRootFor(upstreamBaseURL, endpointPath) {
  const root = endpointBaseURLFor(upstreamBaseURL, endpointPath) || googleBaseFor(upstreamBaseURL);
  if (!root) return null;
  return /\/v1beta$/.test(root) ? root : `${root}/v1beta`;
}

function endpointBaseURLFor(upstreamBaseURL, endpointPath) {
  const path = safeEndpointBasePath(endpointPath);
  if (!path) return null;
  try {
    return `${new URL(String(upstreamBaseURL)).origin}${path}`;
  } catch {
    return null;
  }
}
// Forced-retry arm window: a retry follows its failure within seconds, so
// an arm older than this (consumed late) is stale and must not fire.
const FREE_RETRY_TTL_MS = 60 * 1000;
// Per-episode forced-retry safety cap (archived fluid-failover design: on
// cap, report degraded exhaustion with attempted/remaining counts instead
// of selecting fallbackModel or walking forever). The archived proposal
// named the incumbent 12 as stopping before full chain exhaustion, and
// the shipped sims codify exhaustive eligible-chain traversal, so the
// default is a safety bound above realistic chain lengths (exported and
// option-overridable via `maxFailoverAttempts` for tests/operators).
const MAX_FAILOVER_ATTEMPTS = 32;
// Virtual-dispatch mutex defaults (overridable per setup for tests).
const VIRTUAL_DISPATCH_TTL_MS = 15000;
const VIRTUAL_DISPATCH_POLL_MS = 250;
// Manual `/modelselect wait`: how often the plugin re-reads the service's
// `wait-requests.json` so a panel arm/disarm lands without a model turn.
const WAIT_REQUEST_POLL_MS = 30 * 1000;
// After an auto re-send the wait watches for a fresh terminal failover. If
// none arrives within this window the restart is treated as successful and
// the wait goes idle on its own (a real failure always re-arms first).
const WAIT_RESTART_WATCHDOG_MS = 10 * 60 * 1000;
// After a failed restart the latch scan may already read "clear" (the
// failure never latched), so a level-triggered wake would re-send in a
// tight loop. One restart per minute is the floor between attempts.
const WAIT_RESTART_BACKOFF_MS = 60 * 1000;
// Floor on every scheduled wait wake: arming with nothing latched must not
// fire a "model available" line in the same tick, and a latch that expires
// in a second is not worth a prompt loop.
const WAIT_MIN_WAKE_MS = 5 * 1000;

/** First finite number among `raw[name...]`, else `fallback` (0 is valid). */
function optionNumber(raw, names, fallback) {
  for (const name of names) {
    if (raw && raw[name] !== undefined && raw[name] !== null && raw[name] !== '') {
      const n = Number(raw[name]);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return fallback;
}
// Protocol-mismatch arm window: the one-shot fail-soft retry must not stick
// forever — a retried turn that succeeds leaves its arm behind, and without
// a TTL that stale arm would swallow the next independent mismatch. Arms
// older than this are treated as absent (a fresh mismatch retries again).
const PROTOCOL_RETRY_TTL_MS = 60 * 1000;
// Catalog-miss arm window: a ref that OpenCode does not serve is skipped for
// this long after the first observation. It is NOT a quota latch, and it
// never moves the session off its virtual anchor.
const CATALOG_MISS_RETRY_TTL_MS = 5 * 60 * 1000;

/** Max positive finite number in a list, or null when none qualifies. */
function maxPositive(values) {
  let best = null;
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
    if (best === null || v > best) best = v;
  }
  return best;
}

/**
 * Virtual `limit` derived from the gateway model list: the max
 * `context_length`/`max_completion_tokens` (or `limit`/flat context/output
 * equivalents) published by the gateway. No invented window: when the
 * gateway publishes none, both values stay null and the catalog-miss ledger
 * records the gap; callers attach the documented unknown box (0/0) because
 * the host requires a limit on every model. `models` excludes the virtual
 * entry itself (pass the filtered list) to keep transform replays idempotent.
 */
function virtualLimitFor(models) {
  const list = Array.isArray(models) ? models : [];
  const read = (m) => {
    const box = m && typeof m === 'object' && m.limit && typeof m.limit === 'object' ? m.limit : m;
    if (!box || typeof box !== 'object') return { context: null, output: null };
    return {
      context: Number(box.context ?? box.context_length),
      output: Number(box.output ?? box.max_completion_tokens),
    };
  };
  const rows = list.map(read);
  return {
    context: maxPositive(rows.map((r) => r.context)),
    output: maxPositive(rows.map((r) => r.output)),
  };
}

/** Build a catalog `limit` object from nullable values, omitting nulls. */
function limitBoxFor(context, output) {
  const out = {};
  if (typeof context === 'number' && Number.isFinite(context) && context > 0) out.context = context;
  if (typeof output === 'number' && Number.isFinite(output) && output > 0) out.output = output;
  return out;
}

/**
 * Wire `compatibility` for a virtual entry: the real pick's catalog object,
 * completed with the host's own requirement rule.
 *
 * The chat serializer decides whether a replayed assistant message must
 * carry its reasoning field back (`requireReasoning` -> `reasoning_content`,
 * empty when the turn stored no reasoning) from the REQUEST model: its
 * `compatibility`, `provider`, base URL or id. A virtual pick hides all of
 * them (id `auto-free-first`, provider `modelselect`, base URL the localhost
 * proxy), so a history turn without a reasoning part would replay without
 * `reasoning_content` and a thinking upstream rejects the whole request
 * ("The `reasoning_content` in the thinking mode must be passed back to the
 * API"). Copying the real entry's object keeps every field the real
 * dispatch would have used (`reasoningField`, `requireReasoning`,
 * `maxTokensField`, ...); when the live entry carries none, the host's
 * id/provider/baseURL rule is mirrored so a deepseek pick still requires it.
 */
function compatibilityFor(pick, realModel, upstreamBaseURL) {
  const source = realModel && typeof realModel === 'object' ? realModel.compatibility : null;
  const out = source && typeof source === 'object' ? { ...source } : {};
  const providerID = String(pick?.providerID ?? '').toLowerCase();
  const bare = String(pick?.id ?? '').split('/').pop().toLowerCase();
  const baseURL = String(upstreamBaseURL ?? '').toLowerCase();
  const derived = providerID === 'deepseek' || baseURL.includes('deepseek.com') || bare.includes('deepseek');
  if (out.requireReasoning === undefined && (derived || out.reasoningField !== undefined)) {
    out.requireReasoning = true;
  }
  return out;
}

/** Real catalog model entry behind a pick (`{providerID, id}`), or null. */
function catalogModel(editor, providerID, id) {
  if (!editor || typeof editor.get !== 'function' || !providerID || !id) return null;
  try {
    const live = editor.get(providerID);
    const models = live && live.models;
    const key = String(id);
    const bare = key.split('/').pop();
    if (models instanceof Map) return models.get(key) || models.get(bare) || null;
    if (Array.isArray(models)) return models.find((m) => m && (m.id === key || m.id === bare)) || null;
    if (models && typeof models === 'object') return models[key] || models[bare] || null;
  } catch {
    // absent provider/model: the derivation covers it
  }
  return null;
}

/** Is this Model.Ref a virtual pick on the single virtual provider? */
function isVirtualRef(ref) {
  return Boolean(
    ref &&
      typeof ref === 'object' &&
      ref.providerID === VIRTUAL_PROVIDER &&
      VIRTUAL_MODELS.includes(ref.id),
  );
}

/**
 * Preference pinned by a virtual model id. `auto-free-first` and
 * `auto-go-first` pin their side; `auto-small` deliberately inherits the
 * configured preference so the `small-model` chain decides the order.
 */
function preferenceForVirtualId(id, fallback = 'free-first') {
  const str = String(id ?? '');
  if (str === VIRTUAL_GO) return 'go-first';
  if (str === VIRTUAL_FREE) return 'free-first';
  return fallback;
}

/** `auto-small` always resolves the small-model task, in sessions too. */
function taskTypeForVirtualId(id, taskType) {
  const str = String(id ?? '');
  if (str === VIRTUAL_SMALL) return 'small-model';
  if (str === VIRTUAL_TTS) return 'tts';
  if (str === VIRTUAL_SPEECH) return 'speech';
  if (str === VIRTUAL_EMBEDDING) return 'embedding';
  if (str === VIRTUAL_MUSIC) return 'music';
  if (str === VIRTUAL_DECISION) return 'decision';
  if (str === VIRTUAL_ROUTER) return 'router';
  if (str === VIRTUAL_TOOL_CALL) return 'tool-call';
  if (str === VIRTUAL_IMAGE) return 'image';
  if (str === VIRTUAL_VIDEO) return 'video';
  if (str === VIRTUAL_TRANSCRIPTION) return 'transcription';
  return taskType;
}

/**
 * Which ref actually failed on the wire. Real (non-virtual) event models
 * win — they name the side that failed (e.g. a go-side 429 must not latch
 * the free pick). Virtual anchors carry no side, so fall back to the
 * session's last resolved pick; when nothing is known, use the event
 * model itself.
 */
function refForFailure(sessionID, eventModel, virtualSessions, lastVirtualPick) {
  if (eventModel && typeof eventModel === 'object' && !isVirtualRef(eventModel)) return eventModel;
  // A virtual event model names no wire side, so the session's last resolved
  // pick is the ref that actually failed — even when this session is not
  // (yet) in the virtual set: on turn 1 a retry can fire before `context`
  // populated it, and concurrent aux steps share the session. Arming the
  // virtual anchor itself as the failed ref would exclude no concrete
  // candidate and stall the cascade on the same pick.
  const virtualKnown =
    (virtualSessions && sessionID && virtualSessions.has(sessionID)) ||
    !eventModel ||
    isVirtualRef(eventModel);
  if (virtualKnown && sessionID && lastVirtualPick) {
    const pick = lastVirtualPick.get(sessionID);
    if (pick) return pick;
  }
  return eventModel;
}

/**
 * Failover order: candidates on a provider other than the one that just
 * failed come first, then the remaining candidates. Within each group the
 * chain's own order is kept (free-first / go-first by `autoPreference`),
 * so a different provider is tried before falling back to another model on
 * the same provider, and a free candidate is still preferred where possible.
 */
function orderFailoverChain(refs, failingProvider) {
  const list = (Array.isArray(refs) ? refs : [])
    .map((r) => String(r == null ? '' : r).trim())
    .filter(Boolean);
  const failed = String(failingProvider ?? '').toLowerCase();
  const different = list.filter((r) => String(r).split('/')[0].toLowerCase() !== failed);
  const same = list.filter((r) => String(r).split('/')[0].toLowerCase() === failed);
  // Tier preference is already encoded in the chain order, so grouping by
  // provider is all that is needed here.
  return different.concat(same);
}

function cacheDirFor(directory) {
  return path.join(String(directory || process.cwd()), '.opencode', '.modelselect-cache');
}

// Synthetic proxy errors: on a stamped rosetta request the proxy replaces
// the real upstream body with a 503 `modelselect_upstream_*` envelope and
// stamps its verdict kind onto it (`modelselect_kind`). That stamp is
// authoritative downstream — re-classifying the synthetic wording would
// match our own "upstream error" phrase (EXHAUST_BODY_RE) and turn a
// generic 403 into a 12h paid-limit latch, or a refusal into quota. The
// proxy already wrote the latch via onStatelessFailure before sending, so
// stamped decisions here never latch again; they only name/record/arm.
const SYNTHETIC_PROXY_KINDS = new Set([
  'catalog-miss', 'protocol-mismatch', 'rate-limit', 'free-exhausted',
  'paid-limit', 'auth', 'refusal', 'invalid-request', 'invalid-output',
  'transport', 'unknown',
]);

function syntheticProxyInfo(errorObj) {
  if (!errorObj || typeof errorObj !== 'object') return null;
  const tag = String(errorObj.code ?? errorObj.type ?? '');
  const stamped = String(errorObj.modelselect_kind ?? '');
  if (!tag.startsWith('modelselect_upstream') && !stamped) return null;
  return {
    kind: SYNTHETIC_PROXY_KINDS.has(stamped) ? stamped : 'unknown',
    ttlMs: errorObj.modelselect_ttl_ms != null && Number.isFinite(Number(errorObj.modelselect_ttl_ms))
      ? Number(errorObj.modelselect_ttl_ms)
      : null,
    perModel: typeof errorObj.modelselect_per_model === 'boolean' ? errorObj.modelselect_per_model : null,
    upstreamStatus: Number.isFinite(Number(errorObj.modelselect_upstream_status))
      ? Number(errorObj.modelselect_upstream_status)
      : null,
    upstreamCode: typeof errorObj.modelselect_upstream_code === 'string'
      ? errorObj.modelselect_upstream_code.slice(0, 64)
      : null,
    refusalSource:
      errorObj.modelselect_refusal_source === 'explicit' || errorObj.modelselect_refusal_source === 'inferred'
        ? errorObj.modelselect_refusal_source
        : null,
  };
}

function syntheticProxyInfoFromBody(text) {
  try {
    const parsed = JSON.parse(String(text ?? ''));
    return syntheticProxyInfo(parsed?.error);
  } catch {
    return null;
  }
}

function syntheticProxyInfoFromError(err) {
  // The retry hook receives a host-built error object; the stamped fields
  // may sit on it directly or nested (error/data/cause/response). Walk a
  // few levels, then fall back to recognizing our own message wording —
  // classified as transport (no latch) rather than re-deriving a quota
  // verdict from the synthetic text.
  const seen = new Set();
  const queue = [err];
  let found = null;
  const merge = (hit) => {
    if (!hit) return;
    if (!found) { found = { ...hit }; return; }
    for (const key of Object.keys(hit)) {
      if (found[key] === null || found[key] === undefined) found[key] = hit[key];
    }
  };
  while (queue.length) {
    const cur = queue.shift();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    merge(syntheticProxyInfo(cur));
    for (const k of ['error', 'data', 'cause', 'response', 'body']) {
      if (cur[k] && typeof cur[k] === 'object') queue.push(cur[k]);
    }
    if (seen.size > 12) break;
  }
  const hay = `${err?.message ?? ''} ${err?.code ?? ''} ${err?.type ?? ''} ${err?.error?.message ?? ''}`;
  // An unstamped (old) synthetic envelope degrades to transport, never to a
  // quota verdict re-derived from our own wording. Translation retries are
  // recognized alongside upstream ones for envelopes that predate the stamp.
  if (/modelselect proxy: upstream|modelselect_upstream_|modelselect proxy: translation|modelselect_translation_/.test(hay)) {
    const statusMatch = hay.match(/upstream error (\d{3}) on /);
    merge({
      kind: 'unknown', ttlMs: null, perModel: null, refusalSource: null,
      upstreamStatus: statusMatch ? Number(statusMatch[1]) : null,
      upstreamCode: null,
    });
  }
  return found;
}

// The proxy verdict is computed with isFree:true (classifyStatelessFailure),
// so a paid ref can carry 'free-exhausted'/'rate-limit'; normalize to the
// paid-side name the exclusion trace and arm cause have always used.
function stampedKindFor(kind, isFree, _perModel) {
  if (!isFree && (kind === 'free-exhausted' || kind === 'rate-limit')) return 'paid-limit';
  return kind;
}

function scanRepo(directory) {
  const fs = require('node:fs');
  const root = String(directory || process.cwd());
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).map((d) => d.name);
  } catch {
    return {};
  }
  const has = (...xs) => xs.some((x) => names.includes(x));
  return {
    stackFiles: names.filter((n) =>
      ['package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'pom.xml'].includes(n),
    ),
    hasUI: has('tailwind.config.js', 'components') || names.some((n) => /\.(tsx|vue)$/.test(n)),
    hasE2E: has('playwright.config.ts', 'cypress.config.ts') || names.includes('e2e'),
    hasMech: names.some((n) => /\.(scad|stl|step|stp)$/i.test(n)),
  };
}

function promptTextFromMessages(messages) {
  if (!Array.isArray(messages)) return '';
  return messages
    .flatMap((m) => m?.parts ?? m?.content ?? [])
    .filter((p) => (typeof p === 'string' ? true : p?.type === 'text'))
    .map((p) => (typeof p === 'string' ? p : p.text))
    .join('\n');
}

// v2 `prompt` hook carries `PromptInput.Prompt = { text, files?, agents?,
// skills? }` — not a string and not `{ parts }`. Older shapes (plain string,
// `{ parts }`, `{ content }`) are kept as fallback so tests and any other
// host keep working.
function promptTextFromPrompt(prompt) {
  if (typeof prompt === 'string') return prompt;
  if (prompt && typeof prompt === 'object') {
    if (typeof prompt.text === 'string') return prompt.text;
    if (Array.isArray(prompt.parts)) return promptTextFromMessages([prompt]);
    if (typeof prompt.content === 'string') return prompt.content;
  }
  return '';
}

// File signals from a v2 prompt: `{ uri, name? }` entries. Basename-ish
// strings are enough for the heuristics (they match on extensions/names).
function filesFromPrompt(prompt) {
  if (!prompt || typeof prompt !== 'object' || !Array.isArray(prompt.files)) return [];
  return prompt.files.flatMap((f) => {
    if (!f || typeof f !== 'object') return [];
    const cands = [f.name, f.uri];
    return cands.filter((c) => typeof c === 'string' && c);
  });
}

// The v2 prompt hook event has no `agent` field; agent mentions arrive as
// `prompt.agents = [{ name }]`. First mention wins (single-agent sessions).
function agentFromPrompt(prompt) {
  if (!prompt || typeof prompt !== 'object' || !Array.isArray(prompt.agents)) return undefined;
  const first = prompt.agents.find((a) => a && typeof a.name === 'string' && a.name);
  return first ? first.name : undefined;
}

async function setup(ctx) {
  const opts = normalizeOptions(ctx.options ?? {}, process.env);
  const directory = ctx.location?.directory ?? process.cwd();
  const cacheDir = cacheDirFor(directory);
  // Hook-provided answers are a 2.4.4+ surface. Unknown version (an older
  // host or a test harness without `ctx.app`) disables the branch so the
  // plugin never assumes a response field the server cannot honor.
  const hookResponseEnabled = versionAtLeast(ctx.app?.version, HOOK_RESPONSE_FLOOR);
  // Serving-server version for refusal classification: >=2.5.1 exposes the
  // explicit content-filter result; below that (or unknown) the inferred
  // fallback stays authoritative.
  const serverVersion = ctx.app?.version ?? null;
  // Set by cleanup before anything is torn down: hooks/waiters that wake
  // after an await must not proceed into syncs or resolutions on a dead
  // instance (see releaseAllVirtualDispatch / syncVirtualApiFor).
  let disposed = false;
  // Original `switchModel` captured at patch time (below), restored by
  // cleanup when the current method is still our wrapper.
  let originalSwitchModel = null;
  let patchedSwitchModel = null;

  // Diagnostic: log every session-model rewrite this plugin requests, with
  // the full call args and a stack, so we can see WHICH caller moves a
  // session off `modelselect/auto-rosetta` — and conversely, if this never
  // fires while `session_v2.model` changes, the rewrite is NOT modelselect
  // (it's the host/OpenChamber re-applying session model, or `api.id`
  // re-resolution). Gated by `verbose`. Wraps `ctx.session.switchModel`
  // once, before any hook registration; a host without it is a no-op.
  // NOTE: this can only observe modelselect's own calls; it cannot see a
  // host-internal switch — absence of a log line is itself the signal.
  if (opts.verbose && ctx.session && typeof ctx.session.switchModel === 'function') {
    try {
      originalSwitchModel = ctx.session.switchModel;
      const innerSwitchModel = ctx.session.switchModel.bind(ctx.session);
      patchedSwitchModel = async (...args) => {
        try {
          const payload = args[0];
          console.log(
            '[modelselect] switchModel called',
            JSON.stringify({
              sessionID: payload && payload.sessionID != null ? payload.sessionID : null,
              model: payload && payload.model ? payload.model : null,
              providerID: (payload ? (payload.providerID ?? (payload.model && payload.model.providerID)) : null) ?? null,
              id: (payload ? (payload.id ?? (payload.model && (payload.model.id ?? payload.model.modelID))) : null) ?? null,
            }),
          );
          const stack = new Error('switchModel call site').stack;
          if (stack) console.log(`[modelselect] switchModel caller\n${stack}`);
        } catch {
          // logging must never break the turn
        }
        return innerSwitchModel(...args);
      };
      ctx.session.switchModel = patchedSwitchModel;
    } catch {
      // never break setup
    }
  }

  // One interception report per user turn: repeated physical attempts in the
  // same turn must not rewrite the status file (dedupe), while the next
  // prompt clears the signature so a new turn may report again.
  const interceptStatusSignature = new Map(); // sessionID -> signature
  const routingIo = createRoutingIo(directory);
  const repo = detectRepoSignals(scanRepo(directory));
  const host = resolveHost({
    options: opts,
    env: process.env,
    hasSessionHit: () => sessionMapAnyHit(cacheDir),
  });
  const rawOptions = ctx.options ?? {};
  const prompts = new Map(); // sessionID -> last prompt text
  const promptFiles = new Map(); // sessionID -> last prompt file list (for media detection)
  const lastMedia = new Map(); // sessionID -> last detected requested media (for aux/retry re-resolve)
  const recordingSessions = new Map(); // sessionID -> { ref, startedAt, requestStartAt }
  const recorderLists = new Map(); // sessionID -> array of candidate refs (pending pick)
  const announced = new Map(); // sessionID -> last announced "provider/id" key
  const fallbackExplained = new Map(); // sessionID -> last report signature (failure state, not rendered line)
  const failureReasons = new Map(); // sessionID -> Map<ref, classified cause> for this failover episode
  const history = new Map(); // sessionID -> { task, prompt } last substantive turn
  const failoverArmed = new Map(); // sessionID -> { armedAt, ref }: pending forced retry after a classified failure
  const failoverAttempts = new Map(); // sessionID -> forced retries used in this episode
  const protocolRetry = new Map(); // sessionID -> armedAt: one re-synced retry after a protocol mismatch
  const catalogMissRetry = new Map(); // sessionID|ref -> armedAt: one retry after a runtime catalog miss
  const externalSwitchRecon = new Map(); // sessionID -> { restoreAttempted, restored, switched }: host-side model switch reconciliation
  const rateLimitRetryDone = new Set(); // sessions that already did a bounded rate-limit wait this episode
  const rateLimitRetryArm = new Map(); // sessionID -> { armed, refs[] }: trigger refs queued in rate-limit end order

  const autoReturned = new Set(); // sessions switched back to their auto anchor this turn (status marker)
  const virtualSessions = new Set(); // sessions whose current model is a virtual anchor
  const deprecatedAnchorWarned = new Set(); // sessions already warned about deprecated anchors
  const virtualIds = new Map(); // sessionID -> virtual model id (pins the preference)
  const lastVirtualPick = new Map(); // sessionID -> { providerID, id }: last resolved pick, for aux requests
  const translationBlocked = new Map(); // sessionID -> Set<ref>: picks a translation failure proved unusable (aux re-resolve)
  // A Responses id minted by one concrete model cannot be continued by another:
  // after a concrete failover the next request must be re-anchored to full
  // history instead of carrying the old previous_response_id.
  const staleContinuation = new Set(); // sessionID -> drop previous_response_id once
  const setVirtualPick = (sid, next) => {
    if (!sid || !next) return;
    const prev = lastVirtualPick.get(sid);
    if (prev && (prev.providerID !== next.providerID || prev.id !== next.id)) staleContinuation.add(sid);
    lastVirtualPick.set(sid, next);
  };
  const upstream = new Map(); // providerID -> { baseURL, headers }: live-captured, refreshed per materialize
  const liveCaps = new Map(); // "provider/bare" + bare -> live catalog input capabilities (media filter)
  const registrations = []; // provider/command transform registrations (disposed on cleanup)
  const sessionHookRegistrations = []; // ctx.session.hook return values (disposed on cleanup)
  let syncTransformRegistration = null; // single no-reload transform registration, replaced per sync
  let proxy = null; // localhost forwarder; sessions dispatch through it, it forwards to Zen/Go
  // Per-instance failover bounds (raw options, since normalizeOptions in
  // shared/select.js drops unknown keys; defaults are the exported consts).
  const maxFailoverAttempts = optionNumber(rawOptions, ['maxFailoverAttempts', 'max-failover-attempts'], MAX_FAILOVER_ATTEMPTS);
  const freeRetryTtlMs = optionNumber(rawOptions, ['freeRetryTtlMs', 'free-retry-ttl-ms'], FREE_RETRY_TTL_MS);
  const rateLimitRetryBudgetMs = optionNumber(
    rawOptions,
    ['rateLimitRetryBudgetMs', 'rate-limit-retry-budget-ms'],
    DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS,
  );
  // Cap for `/modelselect wait` and the Work Status arm button. The wait
  // wakes at the earliest latch expiry; this is only the give-up deadline.
  const waitMaxMs = optionNumber(rawOptions, ['waitMaxMs', 'wait-max-ms'], DEFAULT_WAIT_MAX_MS);

  // --- manual wait state -------------------------------------------------
  // `waits` is the live engine state; `wait-<sid>.json` is its published
  // copy (the service renders the Work Status row from it, single writer).
  const waits = new Map(); // sessionID -> { ref, chain, eligible, phase, startedAt, deadline, timer, watchdog }
  const lastFailoverAt = new Map(); // sessionID -> epoch ms of the newest terminal failover
  const autoResend = new Set(); // sessions whose next prompt is our own queued restart
  const waitRequestSeen = new Map(); // sessionID -> last applied panel request nonce
  let waitRequestTimer = null; // panel arm/disarm poller (unref'd)

  /** An armed failover older than the retry window belongs to a finished episode. */
  function armIsStale(armed) {
    const armedAt = armed && typeof armed === 'object' ? armed.armedAt : undefined;
    return Number.isFinite(armedAt) && Date.now() - armedAt > freeRetryTtlMs;
  }

  // --- manual `/modelselect wait` engine ---------------------------------
  // The wait never sleeps for the whole cap: it schedules the earliest latch
  // expiry, re-checks, and only stops at the cap when nothing cleared. A
  // failed auto re-send re-arms it (cap reset from that failure), so one
  // armed wait rides out a whole run of rate-limited restarts.

  /** Publish the live wait state so the Work Status section can render it. */
  function persistWait(sid, state) {
    if (!sid || !state) return;
    writeWaitState(cacheDir, sid, {
      sessionID: sid,
      armed: true,
      ref: state.ref ?? null,
      phase: state.phase === 'restarting' ? 'restarting' : 'armed',
      eligible: Boolean(state.eligible),
      startedAt: state.startedAt,
      deadline: state.deadline,
      updatedAt: Date.now(),
    });
  }

  /** Stop a wait and drop its published state. Returns false when idle. */
  function cancelWait(sid, reason) {
    if (!sid) return false;
    const state = waits.get(sid);
    if (state) {
      if (state.timer) clearTimeout(state.timer);
      if (state.watchdog) clearTimeout(state.watchdog);
      waits.delete(sid);
    }
    clearWaitState(cacheDir, sid);
    if (state && opts.verbose) console.log(`[modelselect] wait stopped (${reason}) session=${sid}`);
    return Boolean(state);
  }

  /**
   * The refs a no-ref wait watches: the session's configured chain, resolved
   * once at arm time so the wake check stays a cheap synchronous latch scan.
   * An explicit ref short-circuits to it (strict match).
   */
  async function waitChainFor(sid, ref) {
    if (ref) return [ref];
    let current = null;
    let taskType;
    let media = [];
    try {
      const raw = JSON.parse(fs.readFileSync(statusFile(cacheDir, sid), 'utf8'));
      if (raw && typeof raw.model === 'string') current = normalizeRef(raw.model);
      if (raw && typeof raw.taskType === 'string') taskType = raw.taskType;
      if (Array.isArray(raw && raw.media)) media = raw.media;
    } catch {
      // no status yet: the session has no pick to anchor on
    }
    let chain = [];
    try {
      const picked = await resolveModel({
        taskType,
        opts,
        cacheDir,
        media,
        capabilitiesFor: liveCapabilitiesFor,
        catalog,
        registry,
        availability: await currentAvailability({ sessionID: sid }),
        tried: [],
        requireRosetta: false,
      });
      chain = Array.isArray(picked && picked.chainAll) ? picked.chainAll : [];
    } catch {
      // chain unknown: waitBlockers falls back to "any latch blocks"
    }
    // The session's ACTUAL model first: a manually pinned ref is not part of
    // the configured chain, yet it is exactly what the user is waiting for.
    // It also anchors the model-switch check below.
    const refs = [current, ...chain].filter(Boolean).map((r) => normalizeRef(r)).filter(Boolean);
    return [...new Set(refs)];
  }

  /** Fresh latches that still block this wait's target, right now. */
  /** Fresh latches that still block this wait's target, right now. */
  function currentWaitBlockers(state) {
    try {
      // `waitBlockers` extracts the entries itself: hand it the raw payload.
      return waitBlockers(readFreeQuota(cacheDir), {
        chain: state.chain,
        ref: state.ref,
        now: Date.now(),
      });
    } catch {
      return [];
    }
  }

  function scheduleWait(sid, state) {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (disposed || state.phase === 'restarting' || !waits.has(sid)) return;
    const now = Date.now();
    const wakeAt = nextWaitWakeAt(currentWaitBlockers(state), state.deadline, now);
    // The backoff floor keeps a failed restart from re-firing instantly when
    // the failure left no latch behind; the cap still bounds it.
    const target = Math.min(Math.max(wakeAt, state.nextWakeAt || 0), state.deadline);
    state.timer = setTimeout(() => {
      state.timer = null;
      void runWaitTick(sid);
    }, Math.max(WAIT_MIN_WAKE_MS, target - now));
    if (typeof state.timer.unref === 'function') state.timer.unref();
  }

  /** Arm (or re-arm) a wait for one session. Returns the state, or null. */
  async function armWait(sid, { ref = null, capMs = waitMaxMs, eligible = false } = {}) {
    if (!sid || opts.suggestOnly) return null;
    cancelWait(sid, 're-arm');
    const cleanRef = ref ? normalizeRef(ref) : null;
    const cap = Number.isFinite(capMs) && capMs > 0 ? Math.min(capMs, waitMaxMs) : waitMaxMs;
    const state = {
      ref: cleanRef || null,
      chain: [],
      eligible: Boolean(eligible),
      phase: 'armed',
      startedAt: Date.now(),
      deadline: Date.now() + cap,
      nextWakeAt: 0,
      timer: null,
      watchdog: null,
    };
    state.chain = await waitChainFor(sid, cleanRef);
    if (disposed) return null;
    waits.set(sid, state);
    persistWait(sid, state);
    scheduleWait(sid, state);
    if (opts.verbose) {
      console.log(`[modelselect] wait armed (${state.ref || 'any chain model'}) until ${new Date(state.deadline).toISOString()} session=${sid}`);
    }
    return state;
  }

  /** The auto re-send phase's guard: no terminal failure => assume success. */
  function startRestartWatchdog(sid, state) {
    if (state.watchdog) clearTimeout(state.watchdog);
    const remaining = state.deadline - Date.now();
    const delay = remaining > 0 ? Math.min(WAIT_RESTART_WATCHDOG_MS, remaining) : WAIT_RESTART_WATCHDOG_MS;
    state.watchdog = setTimeout(() => {
      state.watchdog = null;
      if (disposed) return;
      const cur = waits.get(sid);
      if (cur && cur.phase === 'restarting') cancelWait(sid, 'restart-succeeded');
    }, delay);
    if (typeof state.watchdog.unref === 'function') state.watchdog.unref();
  }

  async function wakeWait(sid, state) {
    if (readModelselectDisabled(cacheDir, sid)) {
      cancelWait(sid, 'disabled');
      return;
    }
    const text = (prompts.get(sid) || '').trim();
    if (state.eligible && text) {
      state.phase = 'restarting';
      persistWait(sid, state);
      autoResend.add(sid);
      try {
        if (readModelselectDisabled(cacheDir, sid)) {
          autoResend.delete(sid);
          cancelWait(sid, 'disabled');
          return;
        }
        await ctx.session.prompt({ sessionID: sid, text, delivery: 'queue' });
        if (opts.verbose) console.log(`[modelselect] wait restart queued prompt session=${sid}`);
        startRestartWatchdog(sid, state);
        return;
      } catch (err) {
        autoResend.delete(sid);
        if (opts.verbose) console.log(`[modelselect] wait restart failed: ${err?.message ?? err}`);
        state.phase = 'armed';
      }
    }
    if (readModelselectDisabled(cacheDir, sid)) {
      cancelWait(sid, 'disabled');
      return;
    }
    await emitChatLine(sid, '[modelselect] model available \u2014 resend to continue');
    cancelWait(sid, 'available');
  }

  async function giveUpWait(sid, state) {
    if (readModelselectDisabled(cacheDir, sid)) {
      cancelWait(sid, 'disabled');
      return;
    }
    const detail = formatWaitBlockers(currentWaitBlockers(state));
    await emitChatLine(sid, `[modelselect] wait gave up after cap \u2014 still blocked: ${detail}`);
    cancelWait(sid, 'cap');
  }

  async function runWaitTick(sid) {
    const state = waits.get(sid);
    if (!state || disposed || state.phase === 'restarting') return;
    if (readModelselectDisabled(cacheDir, sid)) {
      cancelWait(sid, 'disabled');
      return;
    }
    const now = Date.now();
    if (now >= state.deadline) {
      await giveUpWait(sid, state);
      return;
    }
    if (!currentWaitBlockers(state).length) {
      await wakeWait(sid, state);
      return;
    }
    scheduleWait(sid, state);
  }

  /**
   * A terminal failover just surfaced: the session's last turn ended in a
   * failover error. Record it (the wait's auto re-send eligibility) and, when
   * a wait is live, keep it armed with the cap reset from THIS failure so a
   * restart that dies again rides out the next window instead of giving up.
   */
  function noteWaitFailover(sid) {
    if (!sid) return;
    if (readModelselectDisabled(cacheDir, sid)) {
      cancelWait(sid, 'disabled');
      return;
    }
    lastFailoverAt.set(sid, Date.now());
    const state = waits.get(sid);
    if (!state || disposed) return;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (state.watchdog) {
      clearTimeout(state.watchdog);
      state.watchdog = null;
    }
    state.phase = 'armed';
    state.eligible = true;
    state.deadline = Date.now() + waitMaxMs;
    state.nextWakeAt = Date.now() + WAIT_RESTART_BACKOFF_MS;
    persistWait(sid, state);
    scheduleWait(sid, state);
    if (opts.verbose) console.log(`[modelselect] wait re-armed after failover session=${sid}`);
  }

  /** The session moved somewhere this wait is not waiting for: drop it. */
  function checkWaitModelSwitch(sid, model) {
    const state = waits.get(sid);
    if (!state || state.phase === 'restarting') return;
    if (!model || (typeof model === 'object' && isVirtualRef(model))) return;
    const cur = normalizeRef(
      model && typeof model === 'object'
        ? `${String(model.providerID ?? model.provider ?? '').trim()}/${String(model.id ?? model.modelID ?? model.model ?? '').trim()}`
        : model,
    );
    if (!cur) return;
    const anchor = virtualIds.get(sid);
    const targets = [state.ref, ...(state.chain || []), anchor ? `${VIRTUAL_PROVIDER}/${anchor}` : null]
      .filter(Boolean)
      .map((t) => normalizeRef(t))
      .filter(Boolean);
    if (!targets.length || targets.includes(cur)) return;
    cancelWait(sid, 'model-switched');
  }

  /**
   * Apply the service's panel arm/disarm requests once each (by nonce). The
   * service owns `wait-requests.json`; the plugin only ever reads it, so the
   * two processes never race on a write.
   */
  async function applyWaitRequests() {
    if (disposed) return;
    let requests;
    try {
      requests = readWaitRequests(cacheDir);
    } catch {
      return;
    }
    for (const [sid, req] of Object.entries(requests)) {
      if (disposed) return;
      if (!req.nonce || waitRequestSeen.get(sid) === req.nonce) continue;
      waitRequestSeen.set(sid, req.nonce);
      if (req.armed) {
        if (readModelselectDisabled(cacheDir, sid)) {
          cancelWait(sid, 'disabled');
          continue;
        }
        const ts = lastFailoverAt.get(sid);
        await armWait(sid, {
          ref: req.ref,
          capMs: waitMaxMs,
          eligible: Boolean(ts && Date.now() - ts <= waitMaxMs),
        });
      } else {
        cancelWait(sid, 'panel');
      }
    }
  }

  // Per-session chain-failover history (F4): refs a session already failed
  // on and must not re-pick when the chain re-resolves. Per-instance (was a
  // module global): a second setup in the same process must not inherit
  // another instance's episode state.
  const triedRefs = new Map(); // sessionID -> string[] (refs to skip)
  function triedInMemory(sessionID) {
    const list = triedRefs.get(sessionID);
    if (Array.isArray(list) && list.length) return list;
    return null;
  }
  function markTriedInMemory(sessionID, refStr) {
    if (!sessionID || !refStr) return;
    const key = normalizeRef(refStr);
    if (!key) return;
    const list = triedRefs.get(sessionID) || [];
    if (list.includes(key)) return;
    list.push(key);
    triedRefs.set(sessionID, list);
  }
  function clearTried(sessionID) {
    if (!sessionID) return;
    triedRefs.delete(sessionID);
  }

  /** Dispose a hook/transform registration of unknown shape; never throws. */
  async function disposeRegistration(reg) {
    try {
      if (typeof reg === 'function') await reg();
      else if (reg && typeof reg.dispose === 'function') await reg.dispose();
      else if (reg && typeof reg.unsubscribe === 'function') await reg.unsubscribe();
    } catch {
      // cleanup is best-effort
    }
  }

  /** Register a session hook, capturing its disposable return for cleanup. */
  async function registerSessionHook(name, cb) {
    if (!ctx.session || typeof ctx.session.hook !== 'function') return null;
    const reg = await ctx.session.hook(name, cb);
    if (reg) sessionHookRegistrations.push(reg);
    return reg;
  }

  /** Drop every session-keyed entry for one session (deleted/error eviction). */
  function evictSession(sessionID) {
    if (!sessionID) return;
    const sid = String(sessionID);
    prompts.delete(sid);
    promptFiles.delete(sid);
    lastMedia.delete(sid);
    announced.delete(sid);
    fallbackExplained.delete(sid);
    failureReasons.delete(sid);
    history.delete(sid);
    failoverArmed.delete(sid);
    failoverAttempts.delete(sid);
    rateLimitRetryDone.delete(sid);
    rateLimitRetryArm.delete(sid);
    protocolRetry.delete(sid);
    externalSwitchRecon.delete(sid);
    interceptStatusSignature.delete(sid);
    triedRefs.delete(sid);
    cancelWait(sid, 'session-dispose');
    lastFailoverAt.delete(sid);
    waitRequestSeen.delete(sid);
    autoResend.delete(sid);
    autoReturned.delete(sid);
    virtualSessions.delete(sid);
    virtualIds.delete(sid);
    lastVirtualPick.delete(sid);
    translationBlocked.delete(sid);
    staleContinuation.delete(sid);
    for (const key of [...catalogMissRetry.keys()]) {
      if (key.startsWith(`${sid}|`)) catalogMissRetry.delete(key);
    }
    releaseVirtualDispatch(sid);
  }

  /** Clear all session-keyed state (cleanup). */
  function clearAllSessionState() {
    for (const sid of [...waits.keys()]) cancelWait(sid, 'cleanup');
    for (const map of [prompts, promptFiles, lastMedia, announced, fallbackExplained, failureReasons, history, failoverArmed, failoverAttempts, protocolRetry, catalogMissRetry, interceptStatusSignature, triedRefs, virtualIds, lastVirtualPick, translationBlocked, rateLimitRetryArm, lastFailoverAt, waitRequestSeen]) {
      map.clear();
    }
    staleContinuation.clear();
    rateLimitRetryDone.clear();
    autoResend.clear();
    autoReturned.clear();
    virtualSessions.clear();
  }

  // The persisted part of a session's failover history. `triedFor` is what
  // every selection path uses: the current episode's in-memory refs plus the
  // fresh ledger entries. A new prompt only clears the in-memory half.
  function failedRefKeys(sessionID) {
    return sessionID ? readFailedRefKeys(cacheDir, sessionID) : [];
  }
  function triedFor(sessionID) {
    if (!sessionID) return [];
    return [...new Set([...failedRefKeys(sessionID), ...(triedInMemory(sessionID) || [])])];
  }
  function markTried(sessionID, refStr) {
    if (!sessionID || !refStr) return;
    const key = normalizeRef(refStr);
    if (!key) return;
    markTriedInMemory(sessionID, key);
    // No reason here: a classified cause recorded just before must survive.
    recordFailedRef(cacheDir, sessionID, key, null);
  }
  /** Allow a previously failed ref to be dispatched again after a rate-limit wait. */
  function unmarkTried(sessionID, refStr) {
    if (!sessionID || !refStr) return;
    const key = normalizeRef(refStr);
    if (!key) return;
    const list = triedRefs.get(sessionID);
    if (Array.isArray(list)) {
      const kept = list.filter((r) => r !== key);
      if (kept.length) triedRefs.set(sessionID, kept);
      else triedRefs.delete(sessionID);
    }
    unmarkFailedRef(cacheDir, sessionID, key);
  }
  function reasonsFor(sessionID) {
    const merged = new Map();
    if (sessionID) {
      for (const entry of readFailedRefs(cacheDir, sessionID)) {
        merged.set(entry.ref, entry.reason);
      }
    }
    const current = failureReasons.get(sessionID);
    if (current) {
      for (const [key, value] of current) merged.set(normalizeRef(key), String(value));
    }
    return merged;
  }
  // Episode signature for chat reports: the failure state, not the rendered
  // line. Identical state across prompts must not re-print the same report.
  function reportSignature(sessionID, entries, nextRef) {
    const parts = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      const ref = entry && typeof entry === 'object'
        ? (entry.ref ?? `${entry.provider ?? entry.providerID ?? ''}/${entry.model ?? entry.id ?? ''}`)
        : entry;
      const key = normalizeRef(ref);
      if (!key) continue;
      const reason = entry && typeof entry === 'object' ? String(entry.reason ?? '') : '';
      parts.push(`${key}:${reason}`);
    }
    return `${String(sessionID || '')}|${parts.sort().join(',')}|${normalizeRef(nextRef) || ''}`;
  }

  // Key-agnostic provider inventory (`data/model-registry-v2.json`, flattened by core/catalog.js) + live
  // availability (local `/api/model` inventory + Go spend/latches) — the
  // plugin side of the shared chain (F4). Failures degrade: no catalog →
  // legacy tier logic; no availability → unfiltered chain.
  let catalog = null;
  try {
    catalog = await loadCatalogFor(opts, cacheDir);
  } catch {
    catalog = null;
  }
  // Canonical-id index of the local catalog. Rebuilt when the catalog is
  // reloaded (below) — the effective-limit resolution is per-pick and must
  // not re-index on every turn, but must not pin a stale setup snapshot
  // for the instance's whole life either.
  let catalogIndex = catalog ? indexCatalog(catalog) : null;
  // Provider-model v2 registry (`data/model-registry-v2.json`): task -> model id
  // -> provider variants. Loaded beside the catalog; null leaves the v1
  // task entries in charge.
  let registry = null;
  try {
    registry = await loadRegistryFor(opts, cacheDir);
  } catch {
    registry = null;
  }
  // Stale-catalog reload (P8): re-run the same loaders setup used, guarded
  // by the catalog refresh window (option-overridable for tests). The
  // loaders themselves re-read their on-disk caches, so an externally
  // rotated cache file is picked up; remote refetch still follows each
  // loader's own refresh window inside shared/select.js.
  let catalogLoadedAt = Date.now();
  let catalogReloadInFlight = null;
  const catalogReloadTtlMs = optionNumber(
    rawOptions,
    ['catalogReloadTtlMs', 'catalog-reload-ttl-ms'],
    Number(opts.catalogRefreshMinutes) * 60 * 1000,
  );
  async function ensureCatalogFresh() {
    if (disposed) return;
    if (catalogReloadTtlMs > 0 && Date.now() - catalogLoadedAt < catalogReloadTtlMs) return;
    if (catalogReloadInFlight) return catalogReloadInFlight;
    catalogReloadInFlight = (async () => {
      try {
        const nextCatalog = await loadCatalogFor(opts, cacheDir);
        if (nextCatalog) {
          catalog = nextCatalog;
          catalogIndex = indexCatalog(catalog);
        }
      } catch {
        // keep the previous catalog on reload failure
      }
      try {
        const nextRegistry = await loadRegistryFor(opts, cacheDir);
        if (nextRegistry) registry = nextRegistry;
      } catch {
        // keep the previous registry on reload failure
      }
      catalogLoadedAt = Date.now();
    })();
    try {
      await catalogReloadInFlight;
    } finally {
      catalogReloadInFlight = null;
    }
  }

  /**
   * Per-provider bearer token for the proxy/availability probes:
   * explicit option > env key > the requested provider's auth.json entry
   * (console- aliases tried both ways) > the shared resolveToken chain
   * (Zen, then Go). A custom Console route (`/inference/custom/<conn_id>`)
   * authenticates with the OpenCode console credential: the partner's own
   * auth.json entry is skipped there (it is still used for direct
   * upstreams). Never throws, never logs.
   */
  const tokenForProvider = (providerID, endpointPath) =>
    sharedTokenForProvider(providerID, endpointPath, rawOptions, process.env);
  const availabilityCache = { at: 0, value: null };
  const AVAIL_TTL_MS = 60 * 1000;
  // Gateway model list values: the live `ctx.model.list()` entries (carrying
  // `context_length` / `max_completion_tokens`, or `limit`/flat boxes), else
  // the persisted runtime inventory snapshot. First layer of the effective-
  // limit precedence for the concrete model behind a routing alias
  // (core/catalog.js `effectiveLimit`). Fail-open: absent rows fall through
  // to the local catalog, then to no invented limit.
  let gatewayLimitRows = [];
  function rememberGatewayLimits(list) {
    if (!Array.isArray(list) || !list.length) return gatewayLimitRows.length;
    const rows = [];
    for (const m of list) {
      if (!m || typeof m !== 'object') continue;
      const providerID = m.providerID ?? m.provider;
      const id = m.id ?? m.modelID;
      if (!providerID || !id) continue;
      const box = m.limit && typeof m.limit === 'object'
        ? {
            context: m.limit.context ?? m.context ?? m.context_length,
            output: m.limit.output ?? m.output ?? m.max_completion_tokens,
          }
        : {
            context: m.context ?? m.context_length,
            output: m.output ?? m.max_completion_tokens,
          };
      if (typeof box.context !== 'number' && typeof box.output !== 'number') continue;
      rows.push({ providerID: String(providerID), id: String(id), limit: box });
    }
    gatewayLimitRows = rows;
    return rows.length;
  }
  // Virtual anchors take their compaction window from the gateway model list
  // instead of a hard-coded constant. When the gateway serves no entry, the
  // catalog-miss ledger records the gap and no invented limit is attached.
  function syncGatewayLimitLedger(nowMs = Date.now()) {
    const limit = virtualLimitFor(gatewayLimitRows);
    const refs = VIRTUAL_MODELS.map((id) => `${VIRTUAL_PROVIDER}/${id}`);
    if (limit.context !== null || limit.output !== null) {
      clearModelMiss(cacheDir, refs, nowMs);
    } else if (gatewayLimitRows.length === 0) {
      for (const ref of refs) recordModelMiss(cacheDir, ref, { now: nowMs, source: 'gateway-limits' });
    }
  }
  // The effective context/completion limit of a resolved pick: the pick row
  // keeps the alias identity, only the limit values resolve to the concrete
  // model (gateway model list -> local catalog -> unknown, no gate).
  function effectiveLimitFor(model) {
    return effectiveLimit({ index: catalogIndex, model, gateway: gatewayLimitRows });
  }
  // Seed from the persisted snapshot so the first pick, before any live
  // `ctx.model.list()` refresh, still resolves what the runtime last served.
  try {
    const snap = readRuntimeInventory(cacheDir);
    if (snap) rememberGatewayLimits(snap.models);
  } catch {
    // fail open
  }
  // Latest live inventory snapshot (provider → enabled flags); used by
  // captureUpstream so console/external providers captured here get the
  // same baseURL/headers treatment as the engine providers.
  let lastLiveInventory = null;
  // In-process runtime inventory (`ctx.model.list()`): the plugin runs
  // inside the server, so this answers what the runtime actually serves
  // even when the HTTP /api/model probe cannot authenticate (password-
  // protected server on a dynamic port). Feeds the snapshot file the chain
  // gates read, and the availability fallback when HTTP stays silent.
  let ctxInventory = null;
  async function currentAvailability({ force = false, sessionID, providerID, token } = {}) {
    await ensureCatalogFresh();
    if (disposed) return availabilityCache.value;
    // Thread the per-provider token into liveAvailability when the
    // provider is known (it accepts `token` in shared/live-catalog.js);
    // otherwise the normalized global token, as before.
    const resolvedToken = token !== undefined ? token : (providerID ? tokenForProvider(providerID) : opts.token);
    const nowMs = Date.now();
    const cached = availabilityCache.value;
    let base;
    if (!force && cached && nowMs - availabilityCache.at < AVAIL_TTL_MS) {
      base = cached;
    } else {
      base = await liveAvailability({
        env: process.env,
        token: resolvedToken,
        usageUrl: opts.usageUrl,
        cacheDir,
        usage: readUsageLimits(cacheDir),
        writeSnapshot: false,
      });
      // A live inventory answers most calls. When the local server does not
      // answer /api/model, fall back to the persisted snapshot so a recently
      // observed catalog miss is not immediately forgotten. Absent either way
      // means no `models` set and the chain fails open.
      if (base && !base.models) {
        const keys = freshInventoryKeys(cacheDir, nowMs);
        if (keys) base.models = keys;
      }
      // HTTP could not answer (or left providers empty): the in-process
      // registry is the inventory of record. Merged only into the gaps so a
      // working HTTP inventory keeps precedence.
      if (base && (!base.models || !Object.keys(base.providers || {}).length)) {
        try {
          const ci = await ensureCtxInventory(nowMs);
          if (ci) {
            if (!base.models) base.models = ci.keys;
            if (!Object.keys(base.providers || {}).length) base.providers = { ...ci.providers };
          }
        } catch {
          // fail open — the chain keeps its previous behavior
        }
      }
      // A ref already observed missing from this runtime is not a fresh chain
      // candidate on later turns, even when no live inventory snapshot exists.
      base.catalogMisses = readCatalogMisses(cacheDir, nowMs);
      availabilityCache.at = nowMs;
      availabilityCache.value = base;
    }
    lastLiveInventory = base && base.providers ? base : null;
    // Per-session failed refs are a selection-time gate, not just a retry
    // hook detail: merging them into `latched` makes both chain builders skip
    // them on the very first resolve of a new prompt. The 60s cache keeps the
    // live part shared; the ledger is always read fresh.
    const failed = sessionID ? readFailedRefKeys(cacheDir, sessionID, nowMs) : [];
    if (!failed.length) return base;
    const view = { ...base };
    const latched = new Set(Array.isArray(base.latched) ? base.latched.map((k) => normalizeRef(k)).filter(Boolean) : []);
    for (const ref of failed) latched.add(canonicalRef(ref) || ref);
    view.latched = [...latched];
    return view;
  }

  /**
   * Refresh the in-process inventory snapshot from `ctx.model.list()`.
   * Returns `{ at, providers, keys }` or null (no ctx, empty list, write
   * failure — all fail open). Never throws.
   */
  async function refreshCtxInventory(nowMs = Date.now()) {
    try {
      if (!ctx || !ctx.model || typeof ctx.model.list !== 'function') return null;
      const list = await ctx.model.list();
      if (!Array.isArray(list) || !list.length) return null;
      rememberGatewayLimits(list);
      if (gatewayLimitRows.length) syncGatewayLimitLedger(nowMs);
      const inv = normalizeInventory({
        models: list.map((m) => ({
          providerID: m && (m.providerID ?? m.provider),
          id: m && (m.id ?? m.modelID),
          enabled: m ? m.enabled : undefined,
          capabilities: m && m.capabilities && typeof m.capabilities === 'object' ? m.capabilities : null,
          context:
            m && m.limit && typeof m.limit.context === 'number'
              ? m.limit.context
              : m && typeof m.context === 'number'
                ? m.context
                : m && typeof m.context_length === 'number'
                  ? m.context_length
                  : null,
          output:
            m && m.limit && typeof m.limit.output === 'number'
              ? m.limit.output
              : m && typeof m.output === 'number'
                ? m.output
                : m && typeof m.max_completion_tokens === 'number'
                  ? m.max_completion_tokens
                  : null,
        })),
      });
      if (!inv || !inv.models.length) return null;
      const snapshot = writeRuntimeInventory(cacheDir, inv.models, nowMs);
      if (!snapshot) return null;
      rememberCaps(list);
      const entry = { at: Number(nowMs), providers: inv.providers, keys: inventoryKeySet(snapshot) };
      ctxInventory = entry;
      return entry;
    } catch {
      return null;
    }
  }

  /** Cached ctx inventory, refreshed at the availability TTL. */
  async function ensureCtxInventory(nowMs = Date.now()) {
    if (ctxInventory && Number(nowMs) - Number(ctxInventory.at) < AVAIL_TTL_MS) return ctxInventory;
    return refreshCtxInventory(nowMs);
  }

  // Warm the persisted inventory at setup so the first turn already has a
  // per-model gate (the live fetch above still wins when it answers).
  try {
    refreshRuntimeInventory(cacheDir).then(
      () => {},
      () => {},
    );
    // In-process snapshot too: HTTP may never answer on this host, and the
    // chain gates read the file either way.
    refreshCtxInventory(Date.now()).then(
      (entry) => {
        if (!entry) syncGatewayLimitLedger(Date.now());
      },
      () => syncGatewayLimitLedger(Date.now()),
    );
  } catch {
    // never break setup
  }

  // Refresh the upstream map from a live catalog snapshot: baseURL +
  // headers (org id) per real provider. Runs inside every provider
  // transform replay, so the proxy always forwards to fresh values.
  // Unknown providers fall back to the live-verified bases (headers {}).
  // Also snapshots live per-model `capabilities.input` for the media
  // filter — the repo config carries no capabilities, so the live catalog
  // is the only source. Unknown models stay fail-open (kept, not filtered).
  function rememberCaps(models) {
    try {
      const list = models instanceof Map ? [...models.values()] : Array.isArray(models) ? models : [];
      for (const m of list) {
        if (!m || typeof m !== 'object') continue;
        const bare = String(m.id ?? m.modelID ?? '').trim();
        if (!bare) continue;
        const input = m.capabilities && Array.isArray(m.capabilities.input) ? m.capabilities.input : null;
        if (!input) continue;
        // Canonicalize so console-prefixed runtime ids match the catalog-
        // slugged refs the media filter looks up.
        const prov = canonicalProviderID(m.providerID);
        liveCaps.set(bare.toLowerCase(), input);
        if (prov) liveCaps.set(`${prov}/${bare.toLowerCase()}`, input);
      }
    } catch {
      // never break setup
    }
  }
  function captureUpstream(editor) {
    try {
      if (!editor || typeof editor.get !== 'function') return;
      const captureOne = (providerID, live) => {
        const info = live && live.provider ? live.provider : null;
        const baseURL =
          (info && info.settings && typeof info.settings.baseURL === 'string' && info.settings.baseURL) ||
          FALLBACK_UPSTREAM[providerID]?.baseURL;
        const headers =
          info && info.headers && typeof info.headers === 'object' ? { ...info.headers } : {};
        upstream.set(providerID, { baseURL, headers });
        if (live && live.models) rememberCaps(live.models);
      };
      const captured = new Set();
      // Preferred: enumerate the provider registry — every provider the host
      // knows, including console-connected externals (`console-openrouter`,
      // …) whose baseURL/headers the proxy needs to forward a cross-provider
      // pick. No HTTP inventory round-trip required.
      if (typeof editor.list === 'function') {
        for (const rec of editor.list() || []) {
          const info = rec && rec.provider ? rec.provider : null;
          const id = String((info && info.id) || '').trim();
          if (!id) continue;
          captured.add(id);
          captureOne(id, rec);
        }
      }
      // Fallback (editors without list): engine providers PLUS every
      // provider the live HTTP inventory knows about — console-connected
      // external providers carry their own baseURL/headers/org ids,
      // captured the same way (F4: same chain, cross-provider picks need no
      // anchor hop).
      const ids = new Set(Object.keys(FALLBACK_UPSTREAM));
      const invProviders = lastLiveInventory && lastLiveInventory.providers ? lastLiveInventory.providers : null;
      if (invProviders && typeof invProviders === 'object') {
        for (const k of Object.keys(invProviders)) ids.add(k);
      }
      for (const providerID of ids) {
        if (captured.has(providerID)) continue;
        captureOne(providerID, editor.get(providerID));
      }
    } catch {
      // never break setup
    }
  }

  /** Live-catalog `capabilities.input` for a "provider/model" ref, or null when unknown (fail-open). */
  function liveCapabilitiesFor(modelRef) {
    try {
      const s = String(modelRef ?? '').trim().toLowerCase();
      if (!s) return null;
      if (liveCaps.has(s)) return liveCaps.get(s);
      const bare = s.split('/').pop();
      return liveCaps.get(bare) ?? null;
    } catch {
      return null;
    }
  }

  // Auto-rosetta is a different type of virtual: sticky upstream, failover
  // only. Other auto-* anchors re-resolve every turn (task-based routing);
  // rosetta keeps its first pick across turns and only switches when that
  // pick becomes unusable (latch, inventory miss, tried, untranslatable
  // protocol, or media mismatch). A switch always goes through the normal
  // failover report path so the chat gets the summary + details of why.
  function isRosettaVirtualId(virtualId) {
    return String(virtualId ?? '') === VIRTUAL_ROSETTA;
  }

  // True when a sticky rosetta pick can still dispatch. Fail-open on unknown
  // capabilities; fail-closed on latch/inventory/tried/untranslatable.
  function rosettaPickUsable(pick, { availability, tried, mediaReq } = {}) {
    try {
      if (!pick || !pick.providerID || !pick.id) return false;
      const ref = `${String(pick.providerID).trim()}/${String(pick.id).trim()}`;
      const key = normalizeRef(ref);
      if (!key) return false;
      const triedList = Array.isArray(tried) ? tried : [];
      if (triedList.includes(key)) return false;
      if (availability && inventoryRejects(availability, ref)) return false;
      try {
        if (
          isFreeModelRef(pick, readModelTable(cacheDir)) &&
          isFreeQuotaFresh(cacheDir, Date.now(), ref)
        ) {
          return false;
        }
      } catch {
        // latch read failure is fail-open here; inventory check above stands
      }
      const endpoint = typeof pick.endpoint === 'string' && pick.endpoint ? pick.endpoint : 'chat';
      if (!rosetta.canTranslateTarget(endpoint)) return false;
      const media = Array.isArray(mediaReq) ? mediaReq : [];
      if (media.length > 0) {
        const caps = liveCapabilitiesFor(ref);
        if (Array.isArray(caps)) {
          const lower = new Set(caps.map((c) => String(c ?? '').toLowerCase()));
          for (const m of media) {
            const need = String(m ?? '').toLowerCase();
            if (need && !lower.has(need)) return false;
          }
        }
      }
      return true;
    } catch {
      // Fail-open, matching the comment above: these checks are
      // best-effort reads (latch/inventory/caps). An unexpected throw
      // once the positive-evidence checks above have not fired is not
      // evidence the pick is dead, so keep the sticky pick for this
      // turn; a real dispatch failure re-enters through failover.
      return Boolean(pick && pick.providerID && pick.id);
    }
  }

  function upstreamFor(providerID) {
    const pid = String(providerID == null ? '' : providerID).trim();
    if (!pid) return null;
    // Bidirectional console- alias: registry/chain rows carry the catalog
    // slug (`openrouter`) while the provider registry registers the runtime
    // id (`console-openrouter`). Try both forms in both maps so a pick
    // resolves regardless of which side captured the upstream first.
    // The console-connected runtime entry wins when both exist: the host
    // prefixes console providers with `console-`, and a bare catalog-slug
    // entry (models.dev) is not configured and rejects the OpenCode key.
    const bare = pid.startsWith('console-') ? pid.slice('console-'.length) : pid;
    const ids = bare === pid ? [`console-${pid}`, pid] : [pid, bare];
    for (const id of ids) {
      const hit = upstream.get(id);
      if (hit && hit.baseURL) return hit;
      const fb = FALLBACK_UPSTREAM[id];
      if (fb && fb.baseURL) return fb;
    }
    return null;
  }

  // Single virtual provider, auto-registered here in EVERY host — the
  // picker always shows routing. `modelselect` owns one model per
  // auto-preference and points at the plugin's localhost proxy (started
  // below — the port must exist before registration). The proxy forwards
  // each request to the provider origin and catalog-published model base,
  // so cross-provider picks need no anchor hop and sessions never leave
  // virtual mode. Registration is
  // idempotent (remove + add on every replay). The virtual `limit` comes
  // from the gateway model list (no hard-coded window), and OpenCode
  // compacts off the session model's window. The model
  // literals mirror @opencode/schema's `Model.Info.default(providerID,
  // id)` — copied here because the package is zero-dependency. Without a
  // provider transform API the rest of the plugin still resolves and
  // announces, but nothing can dispatch through the virtual models:
  // failures only log.
  const SYSTEMONE_BASE = 'https://opencode.ai/inference/systemone/v1';
  function virtualModelEntry(id, name, type = 'chat') {
    const entry = {
      id,
      modelID: id,
      providerID: VIRTUAL_PROVIDER,
      name,
      type,
      // Broad static input: the host capability-gates attachments off this
      // list at prompt time (before the per-turn pick is known), while the
      // per-turn `applyVirtualApi` sync narrows it to the live pick's real
      // capabilities. The media filter in `resolveModel` then steers turns
      // with pdf/image requests to a pick that actually serves them.
      capabilities: { tools: true, input: ['text', 'image', 'pdf'], output: ['text'] },
      variants: THINK_VARIANTS.map((level) => {
        const wire = toWireEffort(level);
        return wire ? { id: level, settings: { reasoningEffort: wire }, body: { reasoning_effort: wire } } : { id: level };
      }),
      time: { released: 0 },
      cost: [],
      status: 'active',
      enabled: true,
    };
    // No hard-coded virtual window: take the gateway model list's limits
    // when published. The host requires a `limit` on every model (its wire
    // schema rejects one without, and compaction reads `limit.input`), so
    // when the gateway publishes none attach the documented unknown box
    // (0/0, which the host treats as an unknown window) instead of omitting
    // the field. `applyVirtualApi` refines it to the pick's effective limit
    // per turn.
    const virtualLimit = virtualLimitFor(gatewayLimitRows);
    const limit = limitBoxFor(virtualLimit.context, virtualLimit.output);
    entry.limit = { context: limit.context ?? 0, output: limit.output ?? 0 };
    if (type === 'decision') {
      entry.settings = { baseURL: SYSTEMONE_BASE };
    }
    return entry;
  }

  function registerVirtual(editor) {
    captureUpstream(editor);
    if (typeof editor.add !== 'function') return;
    if (typeof editor.remove === 'function') {
      try {
        editor.remove(VIRTUAL_PROVIDER);
      } catch {
        // absent or frozen: the add below still tries
      }
    }
    let baseURL = null;
    try {
      baseURL = proxy ? `http://127.0.0.1:${proxy.port}/v1` : null;
    } catch {
      baseURL = null;
    }
    if (!baseURL) return;
    const orgHeaders = ((upstream.get('opencode') || {}).headers) || {};
    const rosettaEntry = virtualModelEntry(VIRTUAL_ROSETTA, 'Auto Rosetta (OpenAI Responses, proxy-translated to upstream protocol)');
    // auto-rosetta always presents as OpenAI Responses to OpenCode; the proxy
    // translates to the selected upstream protocol.
    rosettaEntry.api = { id: VIRTUAL_ROSETTA, type: 'aisdk', package: '@ai-sdk/openai' };
    editor.add({
      info: {
        id: VIRTUAL_PROVIDER,
        name: 'Modelselect',
        activation: 'enabled',
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL },
        headers: { ...orgHeaders },
      },
      models: [
        virtualModelEntry(VIRTUAL_FREE, 'Auto free-first (modelselect routes every turn) (deprecated)'),
        virtualModelEntry(VIRTUAL_GO, 'Auto go-first (modelselect routes every turn) (deprecated)'),
        virtualModelEntry(VIRTUAL_SMALL, 'Auto small model (lightweight utility tasks: commit messages, session titles/renames, summaries)'),
        rosettaEntry,
        virtualModelEntry(VIRTUAL_TTS, 'Auto TTS (text-to-speech)', 'speech'),
        virtualModelEntry(VIRTUAL_SPEECH, 'Auto speech (realtime voice)', 'speech'),
        virtualModelEntry(VIRTUAL_EMBEDDING, 'Auto embedding (vectorization)', 'embedding'),
        virtualModelEntry(VIRTUAL_MUSIC, 'Auto music (audio composition)', 'music'),
        virtualModelEntry(VIRTUAL_DECISION, 'Auto decision (classification/routing)', 'decision'),
        virtualModelEntry(VIRTUAL_ROUTER, 'Auto router (model routing)', 'chat'),
        virtualModelEntry(VIRTUAL_TOOL_CALL, 'Auto tool-call (function calling)', 'chat'),
        virtualModelEntry(VIRTUAL_IMAGE, 'Auto image (image generation)', 'image'),
        virtualModelEntry(VIRTUAL_VIDEO, 'Auto video (video generation)', 'video'),
        virtualModelEntry(VIRTUAL_TRANSCRIPTION, 'Auto transcription (speech-to-text)', 'transcription'),
      ],
    });
    virtualRegistered = true;
  }

  let virtualRegistered = false;
  // Desired wire protocol per virtual model (see ENDPOINT_PACKAGES);
  // absent = provider default (chat). Applied by applyVirtualApi on every
  // catalog materialize. The catalog is process-global, so the wanted state
  // alone cannot tell two sessions apart — see the dispatch mutex below.
  const virtualApiWanted = new Map(); // virtual model id -> { providerID, id, endpoint }

  // Cross-session dispatch mutex. The catalog entry's `api` (URL path, body
  // serializer, stream decoder) is process-global per virtual id, so two
  // sessions on `auto-free-first` with different wire protocols (chat vs
  // responses) overwrite each other's wanted state: the loser resolves its
  // route against the winner's protocol, gets ModelProtocolUnsupported and
  // fail-softs off its own anchor for no reason. `virtualApiWanted` is
  // therefore written only under this per-virtual-id lock, and the lock is
  // KEPT until that session's next `http.request` — the point where the
  // runner has already resolved the route — so the whole
  // [resolve → syncVirtualApiFor → dispatch] window is exclusive per
  // virtual id. Re-entrant per session (prompt → context → aux → request
  // are one turn), so a session never blocks on itself. A holder that never
  // dispatches (cancelled turn, aborted hook) is stolen after
  // VIRTUAL_DISPATCH_TTL_MS: a leaked hold must slow a peer down, never
  // wedge it.
  const virtualDispatchTtlMs = optionNumber(rawOptions, ['virtualDispatchTtlMs', 'virtual-dispatch-ttl-ms'], VIRTUAL_DISPATCH_TTL_MS);
  const virtualDispatchPollMs = optionNumber(rawOptions, ['virtualDispatchPollMs', 'virtual-dispatch-poll-ms'], VIRTUAL_DISPATCH_POLL_MS);
  const virtualDispatchLocks = new Map(); // virtual id -> { holder, since, generation, waiters }
  const heldVirtualDispatch = new Map(); // session id -> virtual id it holds

  /**
   * Attempt to take the lock for one waiter. Ownership rules (P8): only
   * the queue head may take; a take must observe the expected generation
   * (so a 15s steal or a release handoff cannot be overwritten by a
   * racing poll from another waiter); a live holder (< TTL) is never
   * stolen — only a stale one, by the head. Synchronous, hence atomic
   * against other timers on this thread.
   */
  function tryTakeVirtualDispatch(entry, key, waiter, expectedGeneration) {
    if (disposed || !waiter || waiter.settled) return false;
    if (expectedGeneration !== undefined && entry.generation !== expectedGeneration) return false;
    if (entry.waiters[0] !== waiter) return false;
    if (entry.holder && entry.holder !== waiter.sessionID && Date.now() - entry.since <= virtualDispatchTtlMs) {
      return false;
    }
    if (entry.holder && entry.holder !== waiter.sessionID && heldVirtualDispatch.get(entry.holder) === key) {
      heldVirtualDispatch.delete(entry.holder); // stale holder lost the lock
    }
    entry.waiters.shift();
    if (waiter.timer) {
      clearTimeout(waiter.timer);
      waiter.timer = null;
    }
    waiter.settled = true;
    entry.generation += 1;
    entry.holder = waiter.sessionID;
    entry.since = Date.now();
    heldVirtualDispatch.set(waiter.sessionID, key);
    waiter.resolve(true);
    return true;
  }

  function scheduleVirtualDispatchPoll(entry, key, waiter) {
    waiter.timer = setTimeout(() => {
      waiter.timer = null;
      if (waiter.settled || disposed) return;
      if (!tryTakeVirtualDispatch(entry, key, waiter) && !waiter.settled) {
        scheduleVirtualDispatchPoll(entry, key, waiter);
      }
    }, virtualDispatchPollMs);
    if (typeof waiter.timer.unref === 'function') waiter.timer.unref();
  }

  /** Take the virtual id's dispatch lock for this session (re-entrant). Returns false when disposed. */
  async function acquireVirtualDispatch(virtualId, sessionID) {
    if (disposed || !virtualId || !sessionID) return false;
    const key = String(virtualId);
    const held = heldVirtualDispatch.get(sessionID);
    if (held) {
      if (held === key) {
        const heldEntry = virtualDispatchLocks.get(key);
        if (heldEntry && heldEntry.holder === sessionID) return true; // same turn already holds it
        heldVirtualDispatch.delete(sessionID); // stale record: the lock was stolen/released
      } else {
        releaseVirtualDispatch(sessionID); // anchor changed mid-turn
      }
    }
    let entry = virtualDispatchLocks.get(key);
    if (!entry) {
      entry = { holder: null, since: 0, generation: 0, waiters: [] };
      virtualDispatchLocks.set(key, entry);
    }
    if (!entry.holder && entry.waiters.length === 0) {
      entry.generation += 1;
      entry.holder = sessionID;
      entry.since = Date.now();
      heldVirtualDispatch.set(sessionID, key);
      return true;
    }
    if (entry.holder === sessionID) {
      heldVirtualDispatch.set(sessionID, key);
      return true;
    }
    return new Promise((resolve) => {
      const waiter = { sessionID, resolve, timer: null, settled: false };
      entry.waiters.push(waiter);
      if (!tryTakeVirtualDispatch(entry, key, waiter) && !waiter.settled) {
        scheduleVirtualDispatchPoll(entry, key, waiter);
      }
    });
  }

  /** Drop this session's hold (if any) and hand the lock to the next waiter. */
  function releaseVirtualDispatch(sessionID) {
    if (!sessionID) return;
    const key = heldVirtualDispatch.get(sessionID);
    if (!key) return;
    heldVirtualDispatch.delete(sessionID);
    const entry = virtualDispatchLocks.get(key);
    if (!entry || entry.holder !== sessionID) return;
    entry.holder = null;
    entry.since = 0;
    entry.generation += 1;
    const head = entry.waiters[0];
    if (head && !disposed) tryTakeVirtualDispatch(entry, key, head, entry.generation);
  }

  /** Unload: no session may keep a peer waiting on a dead plugin instance. */
  function releaseAllVirtualDispatch() {
    for (const entry of [...virtualDispatchLocks.values()]) {
      entry.generation += 1;
      entry.holder = null;
      entry.since = 0;
      const waiters = entry.waiters.splice(0, entry.waiters.length);
      for (const waiter of waiters) {
        if (waiter.timer) {
          clearTimeout(waiter.timer);
          waiter.timer = null;
        }
        if (!waiter.settled) {
          waiter.settled = true;
          // Resolve false (never take): woken waiters re-check `disposed`
          // after the await and must not proceed into a sync.
          waiter.resolve(false);
        }
      }
    }
    virtualDispatchLocks.clear();
    heldVirtualDispatch.clear();
  }
  // Desired task-think default per virtual model (see THINK_VARIANTS):
  // reasoningEffort/reasoning_effort for a concrete level, absent for
  // `default`/null (no effort forced — upstream default applies). A manual
  // picker variant needs no wanted state here: the host merges the session
  // ref's variant overlay over these model-level values at dispatch time.
  const virtualThinkWanted = new Map(); // virtual model id -> effort level | null

  // Stateless callers never reach the session hooks, so they arrive at the
  // proxy with no routing headers. Resolve them here from the `small-model`
  // task (commit messages, titles/renames, short summaries) — that is true
  // for every virtual anchor, including `auto-small`. The incoming wire path
  // is fixed by the driver, so incompatible protocols are skipped while the
  // shared `tried` list keeps the proxy from re-picking a failed candidate
  // inside the same request. Returns the RANKED list of compatible candidates
  // once; the proxy walks it to exhaustion inside this one request, so the
  // whole chain gets its chance instead of a fixed number of attempts.
  async function resolveStatelessVirtualPick({ virtualId, body, pathname, tried: triedRefsIn }) {
    const preference = preferenceForVirtualId(virtualId, opts.autoPreference);
    const expected = protocolFromRequestPath(pathname);
    const tried = Array.isArray(triedRefsIn) ? triedRefsIn : [];
    const isRosetta = String(virtualId ?? '') === VIRTUAL_ROSETTA;
    const picked = await resolveModel({
      taskType: taskTypeForVirtualId(virtualId, 'small-model'),
      opts: { ...opts, autoPreference: preference },
      cacheDir,
      media: [],
      capabilitiesFor: liveCapabilitiesFor,
      catalog,
      registry,
      availability: await currentAvailability(),
      tried: tried.slice(),
      requireRosetta: isRosetta,
    });
    // The driver already chose the wire protocol for this stateless request
    // and the proxy cannot switch it mid-flight. The top pick may speak a
    // different protocol (e.g. Anthropic `messages` or OpenAI `responses`
    // while the caller dispatched `chat/completions`), so walk the resolved
    // chain for the first candidate that speaks the incoming protocol.
    // `chainAll` is already ranked and filtered (budget, latch, inventory,
    // tried); real upstream failures are handled by the proxy's own failover
    // and latch, not by re-resolving here.
    const config = (await loadConfig(opts, cacheDir)).config;
    const candidates = Array.isArray(picked.chainAll) && picked.chainAll.length
      ? picked.chainAll
      : [picked.model];
    const done = new Set(tried.map((t) => String(t ?? '').trim()).filter(Boolean));
    const chain = [];
    for (const ref of candidates) {
      const parsed = splitModelRef(ref);
      if (!parsed) continue;
      const full = `${parsed.providerID}/${parsed.id}`;
      if (parsed.providerID === VIRTUAL_PROVIDER || done.has(full)) continue;
      const endpoint = endpointFor(config, full);
      const declaredProtocol = protocolFor(config, full);
      if (isRosetta) {
        // auto-rosetta proxy-translates Responses to the declared protocol.
        if (!rosettaTarget(config, full).ok) continue;
      } else {
        if (!protocolMatches(declaredProtocol ?? endpoint, expected)) continue;
      }
      chain.push({
        providerID: parsed.providerID,
        id: parsed.id,
        endpoint: endpoint ?? null,
        endpointPath: endpointPathFor(config, full) ?? null,
        protocol: declaredProtocol ?? null,
      });
    }
    if (!chain.length) return null;
    if (opts.verbose) {
      const head = chain[0];
      console.log(`[modelselect] stateless route ${virtualId} → ${head.providerID}/${head.id} (kind=${expected || 'default'}${isRosetta ? ',rosetta' : ''}, chain=${chain.length})`);
    }
    return { ...chain[0], chain };
  }

  // A stateless call has no retry hook to classify its failure, so the proxy
  // reports the dead candidate here. Latch it with the same per-model window
  // the session path uses, then refresh availability so the next resolve
  // (and any later stateless call) sees the exclusion immediately.
  async function noteStatelessFailure({ virtualId, providerID, model, status, bodyText, kind, ttlMs, perModel }) {
    if (!providerID || !model) return;
    if (isProtocolMismatch(null, bodyText)) return; // a wire mismatch is not a dead model
    // Refusals, request-shape validation, invalid output and unclassified
    // (unknown) errors are per-candidate/request signals, not a proven dead
    // model — the proxy already failed over / will relay the last real error,
    // so there is nothing safe to latch here.
    if (kind === 'refusal' || kind === 'invalid-request' || kind === 'invalid-output' || kind === 'unknown' || kind === 'transport') return;
    const full = `${providerID}/${model}`;
    const freeSide = isFreeModelRef({ providerID, id: model }, readModelTable(cacheDir));
    const latchKind = kind === 'auth'
      ? 'auth'
      : freeSide
        ? (kind === 'rate-limit' ? 'rate-limit' : 'exhaustion')
        : 'paid-limit';
    // A 429 is account-wide: one shared backoff entry, not a per-model hour.
    // The proxy's decision carries the authoritative scope (`perModel`) and
    // window (`ttlMs`); the kind-derived defaults are only the fallback.
    const shared = typeof perModel === 'boolean' ? !perModel : latchKind === 'rate-limit';
    markFreeQuota(cacheDir, {
      model: shared ? null : full,
      detail: shared
        ? `stateless ${virtualId} ${status} (${full})`
        : `stateless ${virtualId} ${status}`,
      triggerRef: shared ? full : null,
      kind: latchKind,
      ...(typeof ttlMs === 'number' ? { ttlMs } : {}),
    });
    await currentAvailability({ force: true, providerID });
  }

  // Raw options: normalizeOptions drops unknown keys. Only an explicit
  // override is forwarded; otherwise the proxy keeps its production bounds.
  const proxyAttemptTimeoutMs = optionNumber(rawOptions, ['proxyAttemptTimeoutMs', 'proxy-attempt-timeout-ms'], 0);
  const proxyWalkDeadlineMs = optionNumber(rawOptions, ['proxyWalkDeadlineMs', 'proxy-walk-deadline-ms'], 0);
  try {
    proxy = await startProxy({
      getUpstream: upstreamFor,
      // Per-provider token (proxy contract): resolves the requested
      // provider's own auth.json entry when it has one.
      getToken: (providerID, endpointPath) => tokenForProvider(providerID, endpointPath),
      resolveFallback: resolveStatelessVirtualPick,
      isVirtualModel: (id) => VIRTUAL_MODELS.includes(String(id ?? '')),
      onStatelessFailure: noteStatelessFailure,
      cacheDir,
      rateLimitRetryBudgetMs,
      verbose: opts.verbose,
      // Raw-option pass-through (tests / sim only): the proxy keeps its
      // production defaults unless a host config overrides them explicitly.
      ...(proxyAttemptTimeoutMs > 0 ? { upstreamAttemptTimeoutMs: proxyAttemptTimeoutMs } : {}),
      ...(proxyWalkDeadlineMs > 0 ? { statelessWalkDeadlineMs: proxyWalkDeadlineMs } : {}),
      opencodeVersion: String(ctx.app?.version ?? ''),
    });
  } catch (err) {
    console.error(`[modelselect] proxy failed to start: ${err?.message ?? err}`);
    proxy = null;
  }
  if (typeof ctx.provider?.transform === 'function') {
    try {
      const reg = await ctx.provider.transform(registerVirtual);
      if (reg) registrations.push(reg);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] virtual provider registration skipped: ${err?.message ?? err}`);
    }
  }

  // Per-turn pick applier: patches each virtual model's `api` (wire
  // protocol) and `compatibility` (reasoning/max-tokens wire expectations)
  // from virtualApiWanted. Registered AFTER the registration cb (so it sees
  // the fresh entries the registration cb re-materializes) and re-run via
  // `reload()`/`transform()` whenever the wanted state changes.
  function applyVirtualApi(editor) {
    try {
      captureUpstream(editor);
      if (typeof editor.get !== 'function' || !editor.models || typeof editor.models.set !== 'function') return;
      const live = editor.get(VIRTUAL_PROVIDER);
      if (!live) return;
      const current =
        live.models instanceof Map
          ? [...live.models.values()]
          : Array.isArray(live.models)
            ? [...live.models]
            : [];
      let changed = false;
      const gwVirtual = virtualLimitFor(gatewayLimitRows);
      const wantVirtualLimit = limitBoxFor(gwVirtual.context, gwVirtual.output);
      const hasVirtualLimit = Object.keys(wantVirtualLimit).length > 0;
      const next = current.map((m) => {
        if (!m || !VIRTUAL_MODELS.includes(m.id)) return m;
        const wanted = virtualApiWanted.get(m.id) || null;
        const pick0 = wanted || null;
        const real0 = pick0 ? catalogModel(editor, pick0.providerID, pick0.id) : null;
        const isRosetta = m.id === VIRTUAL_ROSETTA;
        const isNonChat = Boolean(m.type) && m.type !== 'chat';
        const isDecision = m.type === 'decision';
        // Wire protocol decides the dispatch package/base; `endpoint` is only
        // the route label (`custom` is a route, never a protocol).
        const wantedProtocol = wanted ? (wanted.protocol ?? wanted.endpoint ?? null) : null;
        // Live catalog first: a model on a non-default endpoint may
        // carry its own AI SDK package — but only when it is one: some
        // catalog entries carry the host provider id instead
        // (`@opencode/ai/providers/<name>`, e.g. Gemini), which the
        // `api.package` lookup does not resolve, silently dropping the
        // pick back on the default route (HTTP 404 live-verified).
        // Anything but an `@ai-sdk/` package falls back to the map.
        const livePkg = real0 && typeof real0.package === 'string' && real0.package ? real0.package : null;
        const pkg = isNonChat
          ? null
          : (isRosetta
              ? '@ai-sdk/openai' // auto-rosetta always presents as Responses to OpenCode
              : (livePkg && livePkg.startsWith('@ai-sdk/'))
                ? livePkg
                : (wantedProtocol ? ENDPOINT_PACKAGES[wantedProtocol] : undefined));
        const patched = { ...m };
        if (pkg) {
          // No url: inherits the provider base — the proxy. All
          // OpenAI-base protocols share the one localhost base; the proxy
          // preserves the driver's path when forwarding to the real base.
          // Google is the exception (see settings.baseURL below): its
          // `:generateContent` paths live outside the OpenAI base.
          // auto-rosetta keeps Responses api always; proxy translates upstream.
          // Auto-rosetta keeps its stable virtual id on the wire: it always
          // dispatches to the proxy (which rewrites body.model to the pick),
          // so `api.id` must never be rewritten to a concrete model. Otherwise
          // the host can re-resolve + persist the session on the concrete ref.
          const apiId = isRosetta ? VIRTUAL_ROSETTA : (wanted ? wanted.id : m.id);
          const api = { id: apiId, type: 'aisdk', package: pkg };
          const same =
            patched.api &&
            patched.api.id === api.id &&
            patched.api.type === api.type &&
            patched.api.package === api.package;
          if (!same) {
            patched.api = api;
            changed = true;
          }
        } else if (patched.api && !isRosetta) {
          delete patched.api; // restore the provider default protocol
          changed = true;
        }
        // Google picks dispatch natively: point the entry at the
        // provider's Google root (derived, never the full per-model URL —
        // the driver appends only `/models/<api.id>:generateContent`, so
        // the root keeps the `/v1beta` suffix; without it dispatch 404s).
        // Leaving a google pick drops a stale Google root so the next
        // dispatch returns to the proxy base.
        // auto-rosetta NEVER uses native google dispatch - it stays on the
        // proxy so the proxy can translate Responses <-> Google.
        const providerBase = pick0 ? (upstreamFor(pick0.providerID) || {}).baseURL : null;
        const wantBase = isDecision
          ? SYSTEMONE_BASE
          : (!isRosetta && wantedProtocol === 'google' && pick0
              ? googleRootFor(providerBase, wanted.endpointPath)
              : null);
        const curBase =
          patched.settings && typeof patched.settings.baseURL === 'string'
            ? patched.settings.baseURL
            : undefined;
        if (wantBase) {
          if (curBase !== wantBase) {
            patched.settings = { ...(patched.settings || {}), baseURL: wantBase };
            changed = true;
          }
        } else if (curBase && (/\/google(\/v1beta)?$/.test(curBase) || curBase === SYSTEMONE_BASE || /\/systemone\/v1$/.test(curBase))) {
          const s = { ...patched.settings };
          delete s.baseURL;
          if (Object.keys(s).length > 0) patched.settings = s;
          else delete patched.settings;
          changed = true;
        }
        // Real-pick wire compatibility: mirror the real model's catalog
        // `compatibility` (reasoning field/requirement, max-tokens field) so
        // the virtual id does not hide it from the request serializer. See
        // compatibilityFor() for why a missing requireReasoning breaks
        // thinking upstreams (deepseek: "reasoning_content ... must be
        // passed back to the API").
        // Real-pick media capabilities: mirror the real model's catalog
        // `capabilities.input` so the virtual id does not hide the pick's
        // modalities from host gating/serialization (a text-only pick
        // behind an image-advertising virtual id fails the turn). Unknown
        // real capabilities keep the broad static default (fail-open).
        // (`pick`/`real` resolved above for the package choice.)
        const pick = pick0;
        const real = real0;
        const liveInput =
          real && real.capabilities && Array.isArray(real.capabilities.input)
            ? real.capabilities.input.filter((c) => typeof c === 'string' && c)
            : null;
        if (liveInput && liveInput.length > 0) {
          const wantCaps = {
            tools: Boolean(real.capabilities.tools ?? true),
            input: [...liveInput],
            output: Array.isArray(real.capabilities.output) ? [...real.capabilities.output] : ['text'],
          };
          if (JSON.stringify(patched.capabilities) !== JSON.stringify(wantCaps)) {
            patched.capabilities = wantCaps;
            changed = true;
          }
        }
        const compat = pick
          ? compatibilityFor(pick, real, (upstreamFor(pick.providerID) || {}).baseURL)
          : {};
        const hasCompat = Object.keys(compat).length > 0;
        const sameCompat = hasCompat
          ? Boolean(patched.compatibility) && JSON.stringify(patched.compatibility) === JSON.stringify(compat)
          : !patched.compatibility;
        if (!sameCompat) {
          if (hasCompat) patched.compatibility = compat;
          else delete patched.compatibility;
          changed = true;
        }
        // Task-think default: mirror the clamped wire effort onto the
        // entry's settings + body (concrete levels only; `default`/null
        // clears a stale hint). A manual picker variant still wins — the
        // host merges the variant overlay over these model-level values
        // per dispatch.
        const think = normalizeThink(virtualThinkWanted.get(m.id));
        const wantEffort = toWireEffort(think);
        const settings = { ...(patched.settings || {}) };
        const body = { ...(patched.body || {}) };
        let settingsChanged = false;
        let bodyChanged = false;
        if (wantEffort) {
          if (settings.reasoningEffort !== wantEffort) {
            settings.reasoningEffort = wantEffort;
            settingsChanged = true;
          }
          if (body.reasoning_effort !== wantEffort) {
            body.reasoning_effort = wantEffort;
            bodyChanged = true;
          }
        } else {
          if (Object.hasOwn(settings, 'reasoningEffort')) {
            delete settings.reasoningEffort;
            settingsChanged = true;
          }
          if (Object.hasOwn(body, 'reasoning_effort')) {
            delete body.reasoning_effort;
            bodyChanged = true;
          }
        }
        if (settingsChanged) {
          if (Object.keys(settings).length > 0) patched.settings = settings;
          else delete patched.settings;
          changed = true;
        }
        if (bodyChanged) {
          if (Object.keys(body).length > 0) patched.body = body;
          else delete patched.body;
          changed = true;
        }
        // The host requires a `limit` on every model (wire schema + compaction
        // reads `limit.input`). A gateway-published virtual window keeps
        // precedence; otherwise refine to the concrete pick's effective limit
        // (gateway row -> local catalog), and fall back to the documented
        // unknown box (0/0) when nothing resolves.
        const pickLimit = pick0 ? effectiveLimitFor(`${pick0.providerID}/${pick0.id}`) : null;
        const wantLimit = hasVirtualLimit
          ? { context: wantVirtualLimit.context ?? 0, output: wantVirtualLimit.output ?? 0 }
          : pickLimit && (pickLimit.context !== null || pickLimit.output !== null)
            ? { context: pickLimit.context ?? 0, output: pickLimit.output ?? 0 }
            : { context: 0, output: 0 };
        const sameLimit =
          Boolean(patched.limit) &&
          patched.limit.context === wantLimit.context &&
          patched.limit.output === wantLimit.output;
        if (!sameLimit) {
          patched.limit = wantLimit;
          changed = true;
        }
        return patched;
      });
      if (changed) editor.models.set(VIRTUAL_PROVIDER, next);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] virtual api apply skipped: ${err?.message ?? err}`);
    }
  }
  if (typeof ctx.provider?.transform === 'function') {
    try {
      const reg = await ctx.provider.transform(applyVirtualApi);
      if (reg) registrations.push(reg);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] virtual api registration skipped: ${err?.message ?? err}`);
    }
  }

  // Point a virtual model's catalog `api` (wire protocol) and
  // `compatibility` at the pick and re-materialize so the NEXT route
  // resolution (URL + body + decoder) matches. Must run in the
  // context/aux hooks — the runner picks the route when it resolves the
  // model, so an http.request-time write would be too late for the current
  // attempt (the routing hook re-assert below only covers retries / next
  // attempts). Best-effort: without a usable SDK hook the proxy still
  // forwards on the driver's default route.
  //
  // The write is taken under the per-virtual-id dispatch mutex and the hold
  // is kept past this call until the session's next `http.request`: the
  // wanted state and the materialized entry are process-global, so a peer
  // session must not re-point them while this session's route is still being
  // resolved (see the mutex block above). `sessionID` is optional — a caller
  // without one writes without a hold (nothing to serialize against).
  async function syncVirtualApiFor(pick, virtualId, sessionID) {
    try {
      if (disposed || !pick || !pick.id || !virtualId) return;
      if (sessionID) {
        const acquired = await acquireVirtualDispatch(virtualId, sessionID);
        // A waiter woken by cleanup (releaseAll) resolves false / sees
        // `disposed`: never sync on a dead instance.
        if (disposed || acquired === false) return;
      }
      let endpoint = typeof pick.endpoint === 'string' ? pick.endpoint : null;
      let endpointPath = typeof pick.endpointPath === 'string' ? pick.endpointPath : null;
      let protocol = typeof pick.protocol === 'string' && pick.protocol ? pick.protocol : null;
      if (!protocol || !endpoint || !endpointPath) {
        const { config } = await loadConfig(opts, cacheDir);
        const ref = `${pick.providerID}/${pick.id}`;
        const bare = String(pick.id).split('/').pop();
        const map = config && config.endpoints;
        if (!endpoint) {
          // Picks stored without an endpoint: the provider-scoped key wins,
          // the bare-id map is the historical fallback.
          endpoint = map && typeof map === 'object'
            ? (typeof map[ref] === 'string' ? map[ref] : typeof map[bare] === 'string' ? map[bare] : null)
            : null;
        }
        if (!endpointPath) {
          endpointPath = endpointPathFor(config, ref);
        }
        if (!protocol) {
          protocol = protocolFor(config, ref);
        }
      }
      if (disposed) return;
      virtualApiWanted.set(virtualId, { providerID: pick.providerID || null, id: pick.id, endpoint, endpointPath, protocol });
      virtualThinkWanted.set(virtualId, normalizeThink(pick.think));
      if (typeof ctx.provider?.reload === 'function') {
        await ctx.provider.reload();
        if (disposed) return;
        if (opts.verbose) {
          console.log(
            `[modelselect] virtual api sync via reload → ${pick.providerID}/${pick.id} (endpoint=${endpoint || 'default'})`,
          );
        }
      } else if (typeof ctx.provider?.transform === 'function') {
        // SDK without `reload`: transform re-materializes. Dispose the
        // previous sync registration before re-registering so exactly
        // one live registration exists (previously one was appended per
        // attempt and never tracked/disposed).
        if (syncTransformRegistration) {
          await disposeRegistration(syncTransformRegistration);
          syncTransformRegistration = null;
        }
        if (disposed) return;
        syncTransformRegistration = await ctx.provider.transform(applyVirtualApi);
        if (disposed) return;
        if (opts.verbose) {
          console.log(
            `[modelselect] virtual api sync via transform → ${pick.providerID}/${pick.id} (endpoint=${endpoint || 'default'})`,
          );
        }
      }
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] virtual api sync skipped: ${err?.message ?? err}`);
    }
  }
  // `/modelselect` chat command: no argument prints status (router-sync,
  // host + source, virtual pick, last pick); `sync on|off` writes the
  // router-sync switch.
  // Output prefers `ctx.session.synthetic` (renders without a model turn —
  // a status read must not cost tokens) and falls back to
  // `ctx.session.prompt` if the host rejects synthetic messages. Never
  // throws: failures only log.
  async function runModelselectCommand({ sessionID, prompt, delivery }) {
    const text = promptTextFromPrompt(prompt);
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    if (tokens[0] && tokens[0].toLowerCase() === ID) tokens.shift(); // tolerate the command word
    const arg = (tokens[0] ?? '').toLowerCase();
    const lines = [];
    if (arg === 'help') {
      lines.push(
        '[modelselect] commands:',
        '/modelselect — show routing-sync, session state, host and last pick.',
        '/modelselect help — show this help without changing routing state.',
        '/modelselect off (alias: disable) — disable routing for this session; persists across restart.',
        '/modelselect on (alias: enable) — re-enable this session; select a modelselect/auto-* model to resume routing.',
        '/modelselect sync on|off — set the shared router-sync switch.',
        '/modelselect doctor — show runtime inventory health and catalog misses.',
        '/modelselect wait [provider/model] [duration] — wait for a model; duration examples: 30s, 15m, 2h (clamped to waitMaxMs).',
        '/modelselect wait stop — cancel the manual wait.',
        '/modelselect recorder start — list unscored routable candidates.',
        '/modelselect recorder pick <N|ref> — select a candidate and start recording.',
        '/modelselect recorder list — show candidates and the active recording.',
        '/modelselect recorder status — show recording state and ledger/proposal paths.',
        '/modelselect recorder done [notes] [--issue] — write a provisional draft and clear recording; --issue opens a GitHub proposal issue.',
      );
    } else if (arg === 'sync') {
      const next = (tokens[1] ?? '').toLowerCase();
      if (next === 'on' || next === 'off') {
        lines.push(
          writeRoutingSync(cacheDir, next === 'on')
            ? `[modelselect] router sync \u2192 ${next}`
            : '[modelselect] router sync change failed (want on or off)',
        );
      } else {
        lines.push(`[modelselect] sync wants on or off (got '${tokens[1] ?? ''}')`);
      }
    } else if (arg === 'doctor') {
      const snap = readRuntimeInventory(cacheDir);
      const keys = snap ? inventoryKeySet(snap) : null;
      lines.push(
        snap
          ? `[modelselect] runtime inventory: ${keys.size} enabled models, ${Math.round((Date.now() - snap.fetchedAt) / 1000)}s old`
          : '[modelselect] runtime inventory: none (chain fails open)',
      );
      if (keys) {
        const missing = [];
        const models = registry && typeof registry === 'object' && registry.models ? registry.models : {};
        for (const entry of Object.values(models)) {
          for (const v of Array.isArray(entry && entry.variants) ? entry.variants : []) {
            const provider = String((v && v.provider) ?? '').toLowerCase();
            const id = String((v && (v.model ?? v.id)) ?? '').trim();
            if (!provider || !id) continue;
            const ref = `${provider}/${id}`;
            if (!keys.has(ref)) missing.push(ref);
          }
        }
        lines.push(`[modelselect] registry variants absent at runtime: ${missing.length ? missing.slice(0, 10).join(', ') : 'none'}`);
      }
      const misses = readCatalogMisses(cacheDir);
      lines.push(`[modelselect] catalog misses: ${misses.length ? misses.map((e) => `${e.key} x${e.count}`).join(', ') : 'none'}`);
    } else if (arg === 'recorder') {
      const sub = (tokens[1] ?? '').toLowerCase();
      if (sub === 'start') {
        let config = null;
        try { const loaded = await loadConfig(opts, cacheDir); config = loaded && loaded.config ? loaded.config : null; } catch { config = null; }
        const availability = await currentAvailability({ sessionID });
        const refs = availability && availability.models ? availability.models : new Set();
        const candidates = unscoredRoutableModels({ config, registry, availability: refs, media: new Set(), maxCost: null, capabilitiesFor: liveCapabilitiesFor });
        const list = (Array.isArray(candidates) ? candidates : []).map((c) => (c && typeof c === 'object' ? c.ref : c)).filter(Boolean);
        recorderLists.set(sessionID, list);
        lines.push(`[modelselect] recorder candidates (${list.length}):`);
        list.slice(0, 15).forEach((ref, i) => {
          const free = (String(ref).endsWith(':free') || String(ref).endsWith('-free')) ? ' [free]' : '';
          lines.push(`${i + 1}. ${ref}${free}`);
        });
        lines.push('Hint: /modelselect recorder pick <N|ref>  and /modelselect recorder done');
      } else if (sub === 'pick') {
        const arg2 = tokens[2];
        const list = recorderLists.get(sessionID) || [];
        let ref = null;
        if (arg2 && /^\d+$/.test(arg2)) {
          const idx = parseInt(arg2, 10) - 1;
          if (idx >= 0 && idx < list.length) ref = list[idx];
        } else if (arg2) {
          ref = arg2;
          if (list.length && !list.includes(ref)) {
            lines.push(`[modelselect] ref not in candidate list: ${ref}`);
            ref = null;
          }
        }
        if (ref) {
          startLedger(cacheDir, sessionID, ref);
          recordingSessions.set(sessionID, { ref, startedAt: Date.now(), requestStartAt: null });
          lines.push(`[modelselect] recording started for ${ref}`);
          lines.push('Use /modelselect recorder done [notes] to finish.');
        } else {
          lines.push('[modelselect] could not resolve candidate; run recorder start first');
        }
      } else if (sub === 'list') {
        const list = recorderLists.get(sessionID) || [];
        const rec = recordingSessions.get(sessionID);
        if (rec) {
          lines.push(`[modelselect] recording: ${rec.ref}`);
        }
        lines.push(`[modelselect] candidates (${list.length}):`);
        list.slice(0, 15).forEach((ref, i) => {
          const free = (String(ref).endsWith(':free') || String(ref).endsWith('-free')) ? ' [free]' : '';
          lines.push(`${i + 1}. ${ref}${free}`);
        });
      } else if (sub === 'status') {
        const rec = recordingSessions.get(sessionID);
        const ledger = readLedger(cacheDir, sessionID);
        lines.push(`[modelselect] recording: ${rec ? rec.ref : 'none'}`);
        lines.push(`[modelselect] events: ${ledger && Array.isArray(ledger.events) ? ledger.events.length : 0}`);
        lines.push(`[modelselect] ledger: ${ledgerPath(cacheDir, sessionID)}`);
        lines.push(`[modelselect] proposal: ${String(ledgerPath(cacheDir, sessionID)).replace('recorder-', 'recorder-proposal-').replace('.json', '.yaml')}`);
      } else if (sub === 'done') {
        const rec = recordingSessions.get(sessionID);
        const ledger = readLedger(cacheDir, sessionID);
        if (!rec || !ledger || !ledger.ref) {
          lines.push('[modelselect] recorder: nothing recorded (use recorder start/pick first)');
          return lines;
        }
        const issueFlag = tokens.includes('--issue');
        const notes = tokens.slice(2).filter((t) => t !== '--issue');
        const draft = computeDraft(ledger);
        if (Array.isArray(draft.notes)) draft.notes = draft.notes.concat(notes);
        else draft.notes = notes.slice();
        const p = writeDraft(cacheDir, sessionID, draft);
        let yamlText;
        try {
          const fs = require('node:fs');
          yamlText = fs.readFileSync(p, 'utf8');
          lines.push(yamlText);
        } catch {
          yamlText = require('./shared/recorder-ledger').formatDraftYaml(draft);
          lines.push(`[modelselect] draft written to ${p}`);
        }
        if (issueFlag) {
          const fs = require('node:fs');
          const os = require('node:os');
          const path = require('node:path');
          const { spawnSync } = require('node:child_process');
          const { sanitizeSessionID } = require('./shared/status');
          const nowISO = new Date().toISOString();
          const body = buildIssueBody({ ref: rec.ref, draftYaml: yamlText, sessionID, nowISO });
          const tempFile = path.join(cacheDir || os.tmpdir(), `recorder-issue-${Date.now()}.md`);
          let created = false;
          let issueUrl = '';
          let exitCode = null;
          const title = `[modelselect recorder] ${rec.ref} — provisional scores`;
          try {
            try { fs.mkdirSync(path.dirname(tempFile), { recursive: true }); } catch {}
            fs.writeFileSync(tempFile, body, 'utf8');
            const res = spawnSync('gh', ['issue', 'create', '--repo', 'dianlight/opencode-modelselect-action', '--title', title, '--label', 'recorder-proposal', '--body-file', tempFile], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            exitCode = res.status;
            if (res.status === 0) {
              created = true;
              issueUrl = String(res.stdout || '').trim().split('\n').pop() || '';
            } else {
              lines.push(`[modelselect] gh issue create failed (exit ${res.status})`);
              lines.push(`[modelselect] manual fallback: gh issue create --repo dianlight/opencode-modelselect-action --title "${title}" --label recorder-proposal --body-file <file>`);
            }
          } catch (e) {
            lines.push(`[modelselect] gh issue create failed (exit ${exitCode == null ? '?' : exitCode})`);
            lines.push(`[modelselect] manual fallback: gh issue create --repo dianlight/opencode-modelselect-action --title "${title}" --label recorder-proposal --body-file <file>`);
          } finally {
            try { fs.unlinkSync(tempFile); } catch {}
          }
          if (created) {
            lines.push(`[modelselect] issue created: ${issueUrl}`);
          }
        }
        recordingSessions.delete(sessionID);
        recorderLists.delete(sessionID);
        clearLedger(cacheDir, sessionID);
        lines.push('[modelselect] recording cleared (config not auto-edited)');
      } else {
        lines.push('[modelselect] usage: recorder start|pick <N|ref>|list|status|done [notes]');
      }
    } else if (arg === 'off' || arg === 'disable') {
      if (!sessionID) {
        lines.push('[modelselect] off needs a session');
      } else {
        const wasDisabled = readModelselectDisabled(cacheDir, sessionID);
        writeModelselectDisabled(cacheDir, sessionID, true);
        clearAutoOrigin(cacheDir, sessionID);
        cancelWait(sessionID, 'disabled');
        clearTried(sessionID);
        failureReasons.delete(sessionID);
        failoverAttempts.delete(sessionID);
        fallbackExplained.delete(sessionID);
        protocolRetry.delete(sessionID);
        externalSwitchRecon.delete(sessionID);
        failoverArmed.delete(sessionID);
        rateLimitRetryArm.delete(sessionID);
        rateLimitRetryDone.delete(sessionID);
        translationBlocked.delete(sessionID);
        lastFailoverAt.delete(sessionID);
        autoResend.delete(sessionID);
        waitRequestSeen.delete(sessionID);
        for (const key of catalogMissRetry.keys()) {
          if (key.startsWith(`${sessionID}|`)) catalogMissRetry.delete(key);
        }
        const onVirtual = virtualSessions.has(sessionID) || Boolean(virtualIds.get(sessionID));
        let switched = null;
        if (onVirtual) {
          const concrete = lastVirtualPick.get(sessionID) || null;
          let ref = concrete && concrete.providerID && concrete.id
            ? { providerID: concrete.providerID, id: concrete.id }
            : null;
          if (!ref) {
            try {
              const fs = require('node:fs');
              const st = JSON.parse(fs.readFileSync(statusFile(cacheDir, sessionID), 'utf8'));
              if (st && typeof st.model === 'string' && st.model.includes('/')) {
                const split = splitModelRef(st.model);
                if (split && split.providerID && split.id && !isVirtualRef(split)) ref = split;
              }
            } catch {
              // no status
            }
          }
          if (!ref && typeof opts.fallbackModel === 'string' && opts.fallbackModel.trim()) {
            const split = splitModelRef(opts.fallbackModel.trim());
            if (split && split.providerID && split.id && !isVirtualRef(split)) ref = split;
          }
          if (ref && typeof ctx.session?.switchModel === 'function') {
            try {
              await ctx.session.switchModel({ sessionID, model: { providerID: ref.providerID, id: ref.id } });
              switched = `${ref.providerID}/${ref.id}`;
            } catch (switchErr) {
              lines.push(`[modelselect] disabled, but could not switch off virtual anchor: ${switchErr?.message ?? switchErr}`);
              lines.push('[modelselect] pick a concrete model manually to leave the proxy path');
            }
          } else if (!ref) {
            lines.push('[modelselect] disabled, but no concrete model known to switch to');
            lines.push('[modelselect] pick a concrete model manually to leave the proxy path');
          }
        }
        virtualSessions.delete(sessionID);
        virtualIds.delete(sessionID);
        lines.push(wasDisabled ? '[modelselect] already off for this session' : '[modelselect] off for this session');
        if (switched) lines.push(`[modelselect] session model → ${switched}`);
        lines.push('[modelselect] plugin routing/restore/stamping disabled for this session (persists across restart; use /modelselect on to re-enable)');
      }
    } else if (arg === 'on' || arg === 'enable') {
      if (!sessionID) {
        lines.push('[modelselect] on needs a session');
      } else {
        const wasDisabled = readModelselectDisabled(cacheDir, sessionID);
        clearModelselectDisabled(cacheDir, sessionID);
        lines.push(wasDisabled ? '[modelselect] on for this session' : '[modelselect] already on for this session');
        lines.push('[modelselect] select a modelselect/auto-* model to resume routing');
      }
    } else if (arg === 'wait') {
      const sub = (tokens[1] ?? '').toLowerCase();
      if (sub === 'stop') {
        lines.push(
          cancelWait(sessionID, 'command')
            ? '[modelselect] wait stopped'
            : '[modelselect] no wait armed',
        );
      } else if (!sessionID) {
        lines.push('[modelselect] wait needs a session');
      } else {
        // `/modelselect wait [ref] [duration]`: a token with a `/` is the
        // target ref (strict match), anything `parseWaitDuration` accepts is
        // the duration (clamped to `waitMaxMs`), in either order. With no ref
        // any model in the session chain counts.
        let ref = null;
        let durationMs = null;
        let bad = null;
        for (const token of tokens.slice(1)) {
          if (token.includes('/')) {
            if (ref) { bad = token; break; }
            ref = token;
            continue;
          }
          const parsed = parseWaitDuration(token);
          if (parsed === null) { bad = token; break; }
          if (durationMs !== null) { bad = token; break; }
          durationMs = parsed;
        }
        if (bad !== null) {
          lines.push(`[modelselect] wait cannot read '${bad}' — use /modelselect wait [provider/model] [15m|1h|12h]`);
        } else {
          const cap = durationMs === null ? waitMaxMs : Math.min(durationMs, waitMaxMs);
          const eligible = lastFailoverAt.has(sessionID);
          const state = await armWait(sessionID, { ref, capMs: cap, eligible });
          if (!state) {
            lines.push('[modelselect] wait could not be armed (suggest-only mode?)');
          } else {
            const target = state.ref || 'any model in this session chain';
            lines.push(`[modelselect] waiting for ${target} until ${new Date(state.deadline).toISOString()} (cap ${Math.round(cap / 60000)}m)`);
            lines.push(
              eligible
                ? '[modelselect] last turn failed over \u2014 the prompt is re-sent automatically when a model frees up'
                : '[modelselect] no failed turn to resume \u2014 you will be notified to resend',
            );
            lines.push('[modelselect] stop: /modelselect wait stop (also stops on a new prompt or a model switch)');
          }
        }
      }
    } else if (arg) {
      lines.push(`[modelselect] unknown argument '${tokens[0]}' — use /modelselect help`);
    } else {
      lines.push(`[modelselect] routing-sync=${readRoutingSync(cacheDir) ? 'on' : 'off'}`);
      lines.push(`[modelselect] session=${sessionID ? (readModelselectDisabled(cacheDir, sessionID) ? 'off' : 'on') : '?'}`);
      // Per-session host view: option/env still win, the session-map leg
      // checks THIS session (setup only knew "any fresh entry").
      const now = resolveHost({
        options: opts,
        env: process.env,
        hasSessionHit: () => sessionMapHit(cacheDir, sessionID),
      });
      lines.push(`[modelselect] host=${now.host} (source=${now.source})`);
      if (sessionID) {
        lines.push(
          virtualSessions.has(sessionID)
            ? `[modelselect] session pick=${VIRTUAL_PROVIDER}/${virtualIds.get(sessionID) || '*'} (re-routes every turn)`
            : '[modelselect] session pick=persisted (not virtual)',
        );
      }
      try {
        const fs = require('node:fs');
        const st = JSON.parse(fs.readFileSync(statusFile(cacheDir, sessionID), 'utf8'));
        const age = typeof st.updatedAt === 'number' ? Math.round((Date.now() - st.updatedAt) / 1000) : null;
        lines.push(
          `[modelselect] last task=${st.taskType ?? '?'} tier=${st.tier ?? '?'} model=${st.model ?? '?'}` +
            `${age === null ? '' : ` (${age}s ago)`}`,
        );
      } catch {
        lines.push('[modelselect] last: no status yet');
      }
    }
    const out = lines.join('\n');
    try {
      await ctx.session.synthetic({ sessionID, text: out });
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] synthetic output failed: ${err?.message ?? err}`);
      try {
        await ctx.session.prompt({ sessionID, text: out, delivery: delivery === 'queue' ? 'queue' : 'steer' });
      } catch (err2) {
        console.error(`[modelselect] command output failed: ${err2?.message ?? err2}`);
      }
    }
  }

  if (typeof ctx.command?.transform === 'function') {
    try {
      const reg = await ctx.command.transform((editor) => {
        editor.add({
          name: ID,
          description: 'Show modelselect status, disable/enable per session (off|on), router sync (sync on|off), runtime catalog health (doctor), recorder (start|pick|list|status|done), or wait for a model (wait [ref] [duration], wait stop)',
          execute: async (input) => {
            try {
              await runModelselectCommand(input);
            } catch (err) {
              console.error(`[modelselect] command failed: ${err?.message ?? err}`);
            }
          },
        });
      });
      if (reg) registrations.push(reg);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] command registration skipped: ${err?.message ?? err}`);
    }
  }

  // Cache the resolved decision model across turns; re-resolve only on
  // failure (or first use) so we don't pay the pool probe every turn.
  let cachedDecisionModel = null;
  let cachedDecisionModels = null;
  let decisionCacheReady = false;

  // Resolve task-type with continuation: zero-signal turns (acks like
  // "do it" / "sì, procedi", answers after a question, any language)
  // inherit the previous substantive turn instead of falling to generic.
  // Returns { taskType, decision, continued } and refreshes history when the
  // turn carries its own signal. Jev sees previous prompt (+ assistant
  // snippet when available) as context on continued turns.
  async function resolveTask({ sessionID, text, files, agent, assistantSnippet }) {
    const prev = (sessionID && history.get(sessionID)) || null;
    const base = {
      prompt: text,
      files,
      repo,
      agent,
      fixedTaskType: opts.taskType,
      agentTaskMap: opts.agentTaskMap,
      defaultTaskType: opts.defaultTaskType,
    };
    const r = opts.continuation
      ? resolveWithHistory(base, prev)
      : (() => {
          const { inferTaskType } = require('./shared/detect');
          const first = inferTaskType(base);
          return { ...first, heuristic: first.taskType, continued: false, ack: false, signal: 1 };
        })();
    let taskType = r.taskType;
    let decision = r.override ? 'pinned' : 'off';
    if ((!opts.taskType || opts.taskType === 'auto') && !r.override) {
      const decisionPrompt = r.continued
        ? continuationState({
            current: text,
            historyPrompt: prev?.prompt ?? '',
            assistantSnippet: assistantSnippet ?? '',
            historyChars: opts.historyChars,
          })
        : text;
      // Resolve a decision model from the pool (fail-open: null if none).
      let decisionModel = opts.decisionModel ? String(opts.decisionModel).trim() : null;
      let decisionModels = null;
      if (!decisionModel && opts.decisionRefine) {
        if (!decisionCacheReady) {
          try {
            const picked = await resolveModel({
              taskType: 'decision',
              opts,
              cacheDir,
              catalog,
              registry,
            });
            cachedDecisionModel = (picked && picked.model) ? String(picked.model).trim() : null;
            cachedDecisionModels = (Array.isArray(picked && picked.chainAll) && picked.chainAll.length) ? picked.chainAll : null;
            decisionCacheReady = true;
          } catch (err) {
            if (opts.verbose) console.log(`[modelselect] decision resolve failed: ${err?.message ?? err}`);
            cachedDecisionModel = null;
            cachedDecisionModels = null;
          }
        }
        decisionModel = cachedDecisionModel;
        decisionModels = cachedDecisionModels;
      }
      const refined = await refineTaskTypeWithDecision({
        heuristic: taskType,
        prompt: decisionPrompt,
        files,
        agent,
        opts,
        cacheDir,
        decisionModel,
        decisionModels,
      });
      // On continued turns a low-confidence / unknown decision answer keeps the
      // inherited task (already the heuristic); a confident override wins.
      taskType = refined.taskType;
      decision = decisionLabel(refined);
      if (r.continued && refined.status !== 'ok') decision = `${decision}+cont`;
    }
    if (!r.override && !r.fastPath) {
      if (r.continued) {
        if (opts.verbose) console.log(`[modelselect] continued task=${taskType} (prev=${prev?.task}) ack=${r.ack}`);
      } else if (shouldRemember({ ...r, taskType })) {
        if (sessionID) history.set(sessionID, { task: taskType, prompt: truncate(text, opts.historyChars) });
      }
    } else if (r.override && sessionID) {
      history.set(sessionID, { task: taskType, prompt: truncate(text, opts.historyChars) });
    }
    return { taskType, decision, continued: r.continued };
  }

  // Fallback delivery for a terse [modelselect] line: append it to the
  // prompt text. v2 shape first (`prompt.text`), then the legacy string /
  // `{ parts }` / `{ content }` forms; returns false when nothing could be
  // edited (e.g. frozen).
  function appendPromptLine(event, line) {
    const p = event.prompt;
    if (p && typeof p === 'object' && typeof p.text === 'string') {
      try {
        p.text = `${p.text}\n${line}`;
        return true;
      } catch {
        return false;
      }
    }
    if (typeof p === 'string') {
      try {
        event.prompt = `${p}\n${line}`;
        return true;
      } catch {
        return false;
      }
    }
    if (p && typeof p === 'object') {
      try {
        if (Array.isArray(p.parts)) {
          p.parts.push({ type: 'text', text: line });
          return true;
        }
        if (typeof p.content === 'string') {
          p.content = `${p.content}\n${line}`;
          return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  }

  // Deliver a chat-visible [modelselect] line without a model turn. The
  // synthetic message is the chat response channel (renders in the chat,
  // costs no tokens); the prompt append is the fallback for hosts that
  // reject synthetic messages, and a queued prompt is the last resort.
  // Returns whether the line was delivered. Never throws.
  async function emitChatLine(sessionID, line, event) {
    if (sessionID && typeof ctx.session?.synthetic === 'function') {
      try {
        await ctx.session.synthetic({ sessionID, text: line });
        return true;
      } catch (err) {
        if (opts.verbose) console.log(`[modelselect] synthetic skipped: ${err?.message ?? err}`);
      }
    }
    if (event && appendPromptLine(event, line)) return true;
    if (sessionID && typeof ctx.session?.prompt === 'function') {
      try {
        await ctx.session.prompt({ sessionID, text: line, delivery: 'queue' });
        return true;
      } catch (err) {
        console.error(`[modelselect] chat line skipped: ${err?.message ?? err}`);
      }
    }
    return false;
  }

  // Chat-visible pick line, delivered through `emitChatLine` (synthetic
  // message first: the chat response, no model turn). The second resolve in
  // the context hook is ~free (24h config cache + 5min quota cache).
  // `switch` (default) emits only when the pick differs from the last
  // announced pick (`appliedKey` is null: virtual picks are never persisted
  // as the session model, so there is no applied pick to compare against);
  // first turn counts as a switch. Never throws — failures only log.
  async function maybeAnnounce(event, text, { files = [], agent = undefined, media } = {}) {
    // Returns the resolved pick (`{ picked, virtualId }`) when the turn
    // resolved one — even when deduped to silence — so the prompt-hook
    // pre-sync can reuse it instead of resolving (and Jev-refining) twice.
    // Null/undefined when nothing resolved (empty text or a resolution failure);
    // with announce=off it still returns the pick so the prompt hook can pre-sync.
    if (!text.trim() || !event.sessionID) return null;
    try {
      const mediaReq = Array.isArray(media) ? media : collectMedia({ files });
      const { taskType, decision } = await resolveTask({ sessionID: event.sessionID, text, files, agent });
      // A virtual session announces its pinned preference (first turn can
      // still miss this: the prompt hook runs before the context hook
      // records the virtual id).
      const virtualId = virtualIds.get(event.sessionID);
      // Rosetta sticky path: reuse the pinned upstream without re-resolving
      // so the session does not switch every turn. No fallback summary here:
      // a switch (with its summary + details) is reported by the failover
      // path when the sticky pick actually becomes unusable.
      if (isRosettaVirtualId(virtualId)) {
        const sticky = lastVirtualPick.get(event.sessionID) || null;
        const availability = await currentAvailability({ sessionID: event.sessionID });
        if (sticky && rosettaPickUsable(sticky, { availability, tried: triedFor(event.sessionID), mediaReq })) {
          const key = `${String(sticky.providerID).trim()}/${String(sticky.id).trim()}`;
          const prev = sessionTask(event.sessionID)?.prev || {};
          const picked = {
            model: key,
            endpoint: sticky.endpoint ?? null,
            endpointPath: sticky.endpointPath ?? null,
            think: sticky.think ?? null,
            taskType,
            tier: typeof prev.tier === 'string' ? prev.tier : opts.tier,
            usage: null,
            excluded: [],
            chainAll: [],
            cost: typeof sticky.cost === 'number' ? sticky.cost : null,
            chainPos: Number.isFinite(sticky.chainPos) ? sticky.chainPos : null,
            chainLen: Number.isFinite(sticky.chainLen) ? sticky.chainLen : null,
          };
          const resolved = { picked, virtualId };
          if (opts.announce === 'off') return resolved;
          // Rosetta shows the used upstream every turn (sticky: same key).
          const line = formatAnnounce({ taskType, tier: picked.tier, model: key, suggestOnly: opts.suggestOnly, decision, usage: null, cost: picked.cost, chainPos: picked.chainPos, chainLen: picked.chainLen });
          if (!(await emitChatLine(event.sessionID, line, event))) {
            console.error(`[modelselect] announce skipped: could not deliver for session ${event.sessionID}`);
            return resolved;
          }
          announced.set(event.sessionID, key);
          return resolved;
        }
        // Sticky unusable (or first turn): fall through to a fresh resolve;
        // the failover report on switch carries the summary + details.
      }
      const effectiveTaskType = taskTypeForVirtualId(virtualId, taskType);
      const effectiveOpts = virtualId ? { ...opts, autoPreference: preferenceForVirtualId(virtualId, opts.autoPreference) } : opts;
      const picked = await resolveModel({ taskType: effectiveTaskType, opts: effectiveOpts, cacheDir, media: mediaReq, capabilitiesFor: liveCapabilitiesFor, catalog, registry, availability: await currentAvailability({ sessionID: event.sessionID }), tried: triedFor(event.sessionID), requireRosetta: isRosettaVirtualId(virtualId) });
      const key = picked.model;
      const resolved = { picked, virtualId };
      // Terminal "nothing usable" report. This is a failure explanation,
      // not a routing announcement, so it also fires with announce=off.
      // Deduped by line: only re-report when the checked set changes.
      if (Array.isArray(picked.excluded) && picked.excluded.length > 0) {
        // Ledger reasons are more specific than the generic availability gate
        // that excluded a ref; keep the printed cause stable across prompts.
        const reasons = reasonsFor(event.sessionID);
        const excluded = picked.excluded.map((item) => {
          const known = reasons.get(normalizeRef(item.ref));
          return known ? { ...item, reason: known } : item;
        });
        const line = formatFallbackSummary(excluded, key);
        const signature = reportSignature(event.sessionID, excluded, key);
        if (line && fallbackExplained.get(event.sessionID) !== signature) {
          if (await emitChatLine(event.sessionID, line, event)) fallbackExplained.set(event.sessionID, signature);
          else console.error(`[modelselect] fallback report skipped: could not deliver for session ${event.sessionID}`);
        }
      }
      if (opts.announce === 'off') return resolved;
      const rosettaEveryTurn = isRosettaVirtualId(virtualId);
      if (!rosettaEveryTurn && !shouldAnnounce(opts.announce, key, null, announced.get(event.sessionID))) return resolved;
      const line = formatAnnounce({
        taskType: picked.taskType,
        tier: picked.tier,
        model: picked.model,
        suggestOnly: opts.suggestOnly,
        decision,
        usage: picked.usage ?? null,
        cost: typeof picked.cost === 'number' ? picked.cost : null,
        chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null,
        chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null,
      });
      if (!(await emitChatLine(event.sessionID, line, event))) {
        console.error(`[modelselect] announce skipped: could not deliver for session ${event.sessionID}`);
        return resolved;
      }
      announced.set(event.sessionID, key);
      return resolved;
    } catch (err) {
      console.error(`[modelselect] announce skipped: ${err?.message ?? err}`);
      return null;
    }
  }

  // Keep OpenChamber's Jev routing categories (`~/.config/openchamber/
  // routing.json`) in sync with the plugin caches before every turn —
  // best-effort, never breaks the turn, and skipped entirely while the
  // router-sync switch is off (`<cacheDir>/routing-sync.json`, default
  // on). Optional: on a machine without OpenChamber the write fails
  // silently and nothing is ever created. The sync is a courtesy for
  // OpenChamber users; the plugin's own routing never reads routing.json.
  async function syncRoutingNow() {
    if (!readRoutingSync(cacheDir)) return;
    try {
      const r = await syncRouting(routingIo);
      if (r.written && opts.verbose) console.log('[modelselect] routing.json synced');
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] routing sync skipped: ${err?.message ?? err}`);
    }
  }

  // Last known task for a session: the per-turn status file first (a
  // virtual session rewrites it every turn), then the continuation
  // history. Returns
  // `{ taskType, prev }` where `prev` is the parsed status (or null).
  function sessionTask(sessionID) {
    try {
      const fs = require('node:fs');
      const st = JSON.parse(fs.readFileSync(statusFile(cacheDir, sessionID), 'utf8'));
      const t = st && typeof st.taskType === 'string' ? st.taskType : '';
      if (t) return { taskType: t, prev: st };
    } catch {
      // missing/unusable status -> fall back to history
    }
    const h = sessionID && history.get(sessionID);
    return h && h.task ? { taskType: h.task, prev: null } : null;
  }

  /** Normalize a Model.Ref / split ref to the `provider/id` key used by tried + inventory. */
  function refString(ref) {
    const rid = ref && (ref.id ?? ref.modelID ?? ref.model);
    if (ref && typeof ref === 'object' && rid) {
      return normalizeRef(`${String(ref.providerID ?? ref.provider ?? '').trim()}/${String(rid).trim()}`);
    }
    return normalizeRef(ref);
  }

  /** Stored auto provenance, or null when this session was never auto-routed. */
  function activeAutoOrigin(sessionID) {
    if (!sessionID) return null;
    const record = readAutoOrigin(cacheDir, sessionID);
    return record && VIRTUAL_MODELS.includes(record.origin) ? record : null;
  }

  function sameModelRef(model, refStr) {
    return Boolean(model && refStr) && refString(model).toLowerCase() === String(refStr).toLowerCase();
  }

  /** A virtual turn starts a fresh auto episode: its provenance is only the anchor. */
  function rememberVirtualOrigin(sessionID, virtualId) {
    if (!sessionID || !VIRTUAL_MODELS.includes(virtualId)) return;
    writeAutoOrigin(cacheDir, sessionID, {
      origin: virtualId,
      concrete: null,
      failedRef: null,
      pendingReturn: false,
      failed: false,
    });
  }

  /** Protocol fail-soft landed on a real ref: remember where to return next turn. */
  function persistAutoFailSoft(sessionID, virtualId, pick) {
    if (!sessionID || !VIRTUAL_MODELS.includes(virtualId)) return;
    const concrete = refString(pick);
    writeAutoOrigin(cacheDir, sessionID, {
      origin: virtualId,
      concrete,
      failedRef: concrete,
      pendingReturn: true,
      failed: false,
    });
  }

  /** An explicit failover inside the same episode updates the current concrete ref. */
  function updateAutoConcrete(sessionID, pick) {
    const record = activeAutoOrigin(sessionID);
    if (!record) return;
    const concrete = refString(pick);
    writeAutoOrigin(cacheDir, sessionID, {
      concrete,
      failedRef: concrete,
      pendingReturn: true,
      failed: false,
    });
  }

  /**
   * Classify a rosetta session whose host model is concrete:
   * - `external`: the host moved the session to a ref modelselect did not land
   *   (no matching `concrete` provenance), e.g. OpenChamber's fallback model;
   * - `landed`: the ref is the one modelselect itself persisted, so the
   *   prompt-boundary restore owns the return and a same-turn failover must
   *   move the concrete session with `switchModel` instead of silently
   *   re-resolving the virtual chain.
   * Returns null while the session still owns its virtual anchor.
   */
  function concreteRosettaState(sessionID, model) {
    const record = activeAutoOrigin(sessionID);
    if (!record || !isRosettaVirtualId(record.origin)) return null;
    if (!model || isVirtualRef(model) || !refString(model)) return null;
    const origin = record.origin;
    if (record.concrete && sameModelRef(model, record.concrete)) return { kind: 'landed', origin, ref: refString(model) };
    return { kind: 'external', origin, ref: refString(model) };
  }

  /** Any failed physical attempt on an auto-derived concrete session requests a return. */
  function noteAutoFailure(sessionID, ref) {
    const record = activeAutoOrigin(sessionID);
    if (!record || !record.concrete) return;
    writeAutoOrigin(cacheDir, sessionID, {
      failedRef: refString(ref) || record.concrete,
      pendingReturn: true,
      failed: true,
    });
  }

  /**
   * True when the live inventory is known and does not contain this ref.
   * Membership goes through the core's `hasKey` — provider case folded, model
   * id exact — so this gate, `modelPresent` and the runtime-catalog miss
   * ledger (`normalizeRef`) all agree. Lowercasing the whole ref here used to
   * make v2 more permissive than the core on mixed-case model ids.
   */
  function inventoryRejects(availability, ref) {
    const key = refString(ref);
    if (!key) return false;
    const misses = availability && (availability.catalogMisses || availability.catalog_misses);
    if (hasKey(misses, key)) return true;
    if (hasKey(availability && availability.latched, key)) return true;
    if (hasKey(availability && availability.unavailableModels, key)) return true;
    const keys = availability && availability.models;
    if (!keys) return false; // absent inventory: fail open
    return !hasKey(keys, key);
  }

  /** Re-resolve one pick for a session using its remembered task/media/tried state. */
  async function resolveSessionPick(sessionID, { preference, availability, tried, media, requireRosetta } = {}) {
    const where = sessionTask(sessionID);
    const taskType = where
      ? where.taskType
      : (
          await resolveTask({
            sessionID,
            text: prompts.get(sessionID) ?? '',
            files: promptFiles.get(sessionID) ?? [],
            agent: undefined,
            assistantSnippet: '',
          })
        ).taskType;
    const virtualId = virtualIds.get(sessionID);
    return resolveModel({
      taskType,
      opts: { ...opts, autoPreference: preference || opts.autoPreference },
      cacheDir,
      media: media || lastMedia.get(sessionID) || (where && where.prev && Array.isArray(where.prev.media) ? where.prev.media : []),
      capabilitiesFor: liveCapabilitiesFor,
      catalog,
      registry,
      availability: availability || await currentAvailability({ sessionID }),
      tried: tried || triedFor(sessionID) || [],
      requireRosetta: requireRosetta ?? isRosettaVirtualId(virtualId),
    });
  }

  /** Pick record stored for aux/retry dispatch from a resolveModel result. */
  function pickFrom(picked, media) {
    const ref = splitModelRef(picked.model);
    return {
      providerID: ref.providerID,
      id: ref.id,
      endpoint: picked.endpoint ?? null,
      endpointPath: picked.endpointPath ?? null,
      think: picked.think ?? null,
      media: picked.media ?? media ?? [],
      cost: typeof picked.cost === 'number' ? picked.cost : null,
      chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null,
      chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null,
    };
  }

  function writePickStatus(sessionID, picked, { sourceSuffix = '', prev, taskType, media, refusalSource } = {}) {
    const where = sessionTask(sessionID);
    const previous = prev || (where && where.prev) || {};
    writeStatus(cacheDir, sessionID ?? 'default', {
      taskType: taskType || picked.taskType,
      tier: picked.tier,
      model: picked.model,
      anchor: typeof previous.anchor === 'string' ? previous.anchor : null,
      limits: effectiveLimitFor(picked.model),
      decision: typeof previous.decision === 'string' ? previous.decision : null,
      goOk: typeof previous.goOk === 'boolean' ? previous.goOk : (picked.goOk ?? null),
      think: picked.think ?? null,
      variant: null,
      freeExhausted: previous.freeExhausted ?? picked.freeExhausted ?? null,
      goPercent: picked.usage && typeof picked.usage.percent === 'number' ? picked.usage.percent : (typeof previous.goPercent === 'number' ? previous.goPercent : null),
      goLimited: picked.usage && typeof picked.usage.limited === 'boolean' ? picked.usage.limited : (typeof previous.goLimited === 'boolean' ? previous.goLimited : null),
      budgetLimited: picked.usage && typeof picked.usage.budgetLimited === 'boolean' ? picked.usage.budgetLimited : (typeof previous.budgetLimited === 'boolean' ? previous.budgetLimited : null),
      source: `${picked.source}${sourceSuffix}`,
      suggestOnly: opts.suggestOnly,
      refusalSource: refusalSource ?? previous.refusalSource ?? null,
      media: picked.media ?? media ?? previous.media ?? [],
    });
  }

  // Hook-response interception is display-only. Keep every field already in
  // the session status (the current virtual pick, task, tier, quota view)
  // and only append the `+intercept` source suffix, so Work Status shows the
  // answered request without persisting a pick, override, or anchor change.
  // The same turn's repeated physical attempts collapse into one write; the
  // prompt hook clears the signature for the next turn.
  function recordInterceptStatus(sessionID, meta = {}) {
    if (!sessionID) return false;
    const where = sessionTask(sessionID);
    const prev = (where && where.prev) || {};
    const base = String(prev.source || 'config').replace(/\+intercept$/, '');
    const source = `${base}+intercept`;
    const signature = `${where?.taskType ?? prev.taskType ?? ''}|${prev.model ?? ''}|${prev.tier ?? ''}|${source}`;
    if (interceptStatusSignature.get(sessionID) === signature) return false;
    // Spread the prior payload unchanged (model, tier, task, quota view,
    // provenance) and only rewrite the source suffix; nothing else changes.
    const written = writeStatus(cacheDir, sessionID, {
      ...prev,
      taskType: where?.taskType ?? prev.taskType ?? null,
      source,
      suggestOnly: opts.suggestOnly,
      media: Array.isArray(prev.media) ? prev.media : [],
      ...meta,
    });
    if (written) interceptStatusSignature.set(sessionID, signature);
    return Boolean(written);
  }

  // Refusal provenance in the session status file: preserve the current pick
  // payload and stamp only the source enum (never bodies). The cause itself
  // (`refusal`) is recorded in the failed-refs ledger by recordFailureReason.
  function recordRefusalStatus(sessionID, refusalSource) {
    if (!sessionID || (refusalSource !== 'explicit' && refusalSource !== 'inferred')) return;
    const where = sessionTask(sessionID);
    const prev = (where && where.prev) || {};
    writeStatus(cacheDir, sessionID, { ...prev, refusalSource });
  }

  function recordFailureReason(sessionID, ref, reason, refusalSource) {
    if (!sessionID || !ref) return;
    let reasons = failureReasons.get(sessionID);
    if (!reasons) {
      reasons = new Map();
      failureReasons.set(sessionID, reasons);
    }
    const key = normalizeRef(ref);
    const prev = reasons.get(key);
    // The retry hook runs last and sees only the stream symptom, while an
    // earlier hook saw the real status: a generic `error:<type>` never
    // replaces a classified cause (see mergeFailureReason).
    const next = mergeFailureReason(prev, reason);
    if (next === prev && !refusalSource) return;
    reasons.set(key, next);
    recordFailedRef(cacheDir, sessionID, key, next, { refusalSource: next === 'refusal' ? refusalSource : null });
    if (next === 'refusal') recordRefusalStatus(sessionID, refusalSource);
  }

  // The proxy owns upstream failures on rosetta requests: it latches the
  // real status (429, 401, ...) and only the host-visible stream error
  // reaches the retry hook. When that error is generic, reuse the fresh
  // latch so the failover report names the upstream cause instead of the
  // symptom (`error:provider.invalid-output`).
  function latchCauseFor(ref) {
    const key = refString(ref);
    if (!key || !cacheDir) return null;
    try {
      const fresh = latchEntries(readFreeQuota(cacheDir)).filter((e) => freeQuotaFresh(e));
      const hit = fresh.find((e) => latchKeyApplies(e.key, key));
      if (!hit) return null;
      if (hit.kind === 'rate-limit') return 'rate-limited';
      if (hit.kind === 'auth') return 'auth';
      if (hit.kind === 'paid-limit') return 'paid-limit';
      if (hit.kind === 'exhaustion' || hit.kind === 'free-exhausted') return 'exhausted';
    } catch {
      // a failed lookup must never break the turn
    }
    return null;
  }

  // Chat-visible runtime failover report: the refs this episode already
  // failed on (with their classified cause) and the candidate now tried.
  // Delivered by `emitChatLine`: zero model turn via a synthetic message,
  // prompt append only when the host rejects it. Deduped against the
  // selection-time fallback report so the same line is never printed twice.
  async function emitFailoverReport(event, sessionID, refs, nextRef, meta = {}) {
    if (!sessionID) return;
    // No replacement model: this report IS the turn's terminal failure, so an
    // armed wait must learn that its last turn died over and re-arm (cap
    // reset from this failure) before anything else runs.
    if (!nextRef) noteWaitFailover(sessionID);
    const reasons = reasonsFor(sessionID);
    const tried = Array.isArray(refs) ? refs : [];
    const gateExcluded = Array.isArray(meta.excluded) ? meta.excluded : [];
    const chainAll = Array.isArray(meta.chainAll) ? meta.chainAll : [];
    // Three classes stay separate: refs this session actually tried (with a
    // classified cause), still-usable chain candidates that were not tried,
    // and selection-time gate exclusions (the repeated variants).
    const usedKey = nextRef ? refString(nextRef) : '';
    const items = [];
    const excluded = [];
    const notTried = [];
    const blocked = new Set();
    for (const ref of tried) {
      const key = refString(ref);
      if (!key || key === usedKey || blocked.has(key)) continue;
      blocked.add(key);
      items.push({ ref: key, reason: reasons.get(key) || (ref && ref.reason) || 'unavailable' });
    }
    for (const item of gateExcluded) {
      if (!item) continue;
      const raw = item.ref ?? (item.provider && item.model ? `${item.provider}/${item.model}` : item);
      const key = refString(raw);
      if (!key || key === usedKey) continue;
      if (blocked.has(key)) {
        const failed = items.find((e) => e.ref === key);
        if (failed && failed.reason === 'unavailable') failed.reason = item.reason || 'unavailable';
        continue;
      }
      blocked.add(key);
      excluded.push({ ref: key, reason: item.reason || reasons.get(key) || 'unavailable' });
    }
    for (const ref of chainAll) {
      const key = refString(ref);
      if (!key || key === usedKey || blocked.has(key)) continue;
      blocked.add(key);
      notTried.push({ ref: key });
    }
    const line = formatFailoverSummary(
      { items, excluded, notTried },
      nextRef ? normalizeRef(nextRef) : nextRef,
      meta.fullDetail ? Infinity : 2,
      meta,
    );
    const signature = reportSignature(
      sessionID,
      tried.map((ref) => ({ ref, reason: reasons.get(normalizeRef(ref)) || 'unavailable' })),
      nextRef,
    );
    if (!line || fallbackExplained.get(sessionID) === signature) return;
    const emitted = await emitChatLine(sessionID, line, event);
    if (emitted) fallbackExplained.set(sessionID, signature);
  }

  // A classified failure: remember the ref (so the cascade never re-picks
  // it) and arm a forced retry. Applies to virtual anchors and explicit
  // models alike — a pinned model that is disabled, unavailable or out of
  // credit must move on too. Zen publishes no free-quota endpoint
  // (anomalyco/opencode#18648), so the failed real request IS the check.
  function armFailover(sessionID, ref, cause, refusalSource) {
    if (!sessionID || opts.suggestOnly) return;
    // Virtual anchors and explicit models both fail over now: a real model
    // that is disabled, unavailable, exhausted or errors at runtime is
    // remembered here so the retry hook can move the session to the next
    // chain candidate. The old virtual-only guard left explicitly pinned
    // sessions (CI, `model:` input, manual picker) stuck on a dead model.
    const rid = ref && (ref.id ?? ref.modelID ?? ref.model);
    const failingRef = ref && typeof ref === 'object' && rid
      ? normalizeRef(`${String(ref.providerID ?? ref.provider ?? '').trim()}/${String(rid).trim()}`)
      : normalizeRef(ref);
    if (!failingRef) return;
    recordFailureReason(sessionID, failingRef, cause, refusalSource);
    markTried(sessionID, failingRef);
    failoverArmed.set(sessionID, { armedAt: Date.now(), ref: failingRef, refusalSource: refusalSource ?? null });
    // Remember the virtual anchor BEFORE any retry can consult it. On turn 1
    // a retry can fire before the `context` hook has populated the virtual
    // session; a rosetta session must still be recognized as virtual so
    // `forceFailoverRetry` never takes the explicit-model switch branch.
    // Never clobber existing fail-soft provenance (`noteAutoFailure` may
    // already have written concrete/pendingReturn/failed) — only fill in a
    // missing record.
    const originVirtualId = virtualIds.get(sessionID) || null;
    if (originVirtualId && VIRTUAL_MODELS.includes(originVirtualId)) {
      virtualSessions.add(sessionID);
      if (!activeAutoOrigin(sessionID)) rememberVirtualOrigin(sessionID, originVirtualId);
    }
    if (opts.verbose) {
      console.log(`[modelselect] failover armed after ${failingRef} (${cause}) session=${sessionID}`);
    }
  }

  /**
   * Chain-exhaustion rate-limit recovery: wait (bounded by
   * `rateLimitRetryBudgetMs`, default 5 min) for fresh rate-limit latches in
   * expiry order, clear their keys, and force the first trigger ref in that
   * order. Remaining refs are queued on `rateLimitRetryArm` and consumed by
   * subsequent `retry` events. One round per failover episode.
   */
  async function maybeRateLimitWaitRetry(event, sessionID, armed) {
    if (!sessionID || opts.suggestOnly || rateLimitRetryBudgetMs <= 0 || rateLimitRetryDone.has(sessionID)) {
      return false;
    }
    if (readModelselectDisabled(cacheDir, sessionID)) return false;
    rateLimitRetryDone.add(sessionID);
    const { refs, sleptMs } = await waitAndPlanRateLimitRetries(cacheDir, {
      budgetMs: rateLimitRetryBudgetMs,
    });
    if (!refs.length) return false;
    if (readModelselectDisabled(cacheDir, sessionID)) return false;
    if (opts.verbose) {
      console.log(`[modelselect] rate-limit wait ${sleptMs}ms → retry ${refs.join(', ')} session=${sessionID}`);
    }
    const queued = refs.slice();
    const first = queued.shift();
    if (queued.length) rateLimitRetryArm.set(sessionID, { armed, refs: queued });
    return forceFailoverRetry(event, armed, first);
  }

  /**
   * Consume a failover arm: re-resolve the chain skipping every ref this
   * session already failed on, prefer a different provider, then the next
   * candidate in configured order, and force one more attempt on that pick.
   * When no candidate survives, leave the decision untouched so the error
   * surfaces — that is the "all limits reached" terminal case.
   */
  async function forceFailoverRetry(event, armed, forcedRef = '') {
    const sessionID = event.sessionID;
    const autoOrigin = sessionID ? activeAutoOrigin(sessionID) : null;
    // Protocol fail-soft temporarily dispatches on a concrete ref, but a
    // model-unavailable failure still belongs to the auto episode. Keep
    // failover on the virtual anchor instead of letting the terminal error
    // escape before the next chain candidate is tried.
    if (!sessionID || opts.suggestOnly) return;
    if (readModelselectDisabled(cacheDir, sessionID)) return;
    const attempts = failoverAttempts.get(sessionID) || 0;
    try {
      // A bounded rate-limit wait cleared this ref's latch: allow it back into
      // the chain so the forced dispatch can actually reach it.
      if (forcedRef) unmarkTried(sessionID, normalizeRef(forcedRef));
      const virtualId = virtualIds.get(sessionID) || (isVirtualRef(event.model) ? event.model.id : null) || autoOrigin?.origin || null;
      // Auto-rosetta can NEVER take the explicit-model (non-virtual) branch:
      // it always re-resolves the pinned upstream THROUGH THE PROXY. Its
      // session is always considered virtual, even when `event.model` is
      // momentarily a concrete ref or the virtual session set hasn't been
      // populated yet on turn 1. SwitchModel is never called to move a
      // rosetta session to a real model. (Protocol fail-soft has its own
      // rosetta guard; failover needs it too.)
      const rosetta = isRosettaVirtualId(virtualId);
      // Make retry-time `isVirtual` robust on turn 1: a rosetta session is
      // virtual regardless of ordering, and the anchor is remembered before
      // any arm can consult it.
      let isVirtual =
        rosetta || Boolean(sessionID && (virtualSessions.has(sessionID) || isVirtualRef(event.model) || autoOrigin));
      if (rosetta && sessionID) {
        virtualSessions.add(sessionID);
        virtualIds.set(sessionID, virtualId);
        if (!activeAutoOrigin(sessionID)) rememberVirtualOrigin(sessionID, virtualId);
      }
      // Host-side switch reconciliation. A rosetta origin can stay active while
      // the host session model is concrete: modelselect landed it itself
      // (protocol fail-soft / earlier forced switch) or something outside
      // modelselect moved it (e.g. OpenChamber's fallbackModel). The rosetta
      // branch below deliberately never calls switchModel, so without this the
      // retry keeps dispatching the concrete model while reporting a virtual
      // next pick. A landed ref may only fail over concretely; an external one
      // is restored to the anchor first, and gets ONE concrete switch as the
      // last resort, with fail-soft provenance so the next prompt returns.
      let externalForcedConcrete = false;
      let externalOrigin = null;
      const preference = virtualId ? preferenceForVirtualId(virtualId, opts.autoPreference) : opts.autoPreference;
      if (rosetta && sessionID) {
        const concreteState = concreteRosettaState(sessionID, event.model);
        if (concreteState && concreteState.kind === 'landed') {
          isVirtual = false;
        } else if (concreteState) {
          externalOrigin = concreteState.origin;
          const recon = externalSwitchRecon.get(sessionID) || {};
          if (!recon.restoreAttempted) {
            recon.restoreAttempted = true;
            externalSwitchRecon.set(sessionID, recon);
            if (readModelselectDisabled(cacheDir, sessionID)) return;
            try {
              await ctx.session.switchModel({
                sessionID,
                model: { providerID: VIRTUAL_PROVIDER, id: concreteState.origin },
              });
              recon.restored = true;
              virtualSessions.add(sessionID);
              virtualIds.set(sessionID, concreteState.origin);
              rememberVirtualOrigin(sessionID, concreteState.origin);
            } catch (restoreErr) {
              if (opts.verbose) console.log(`[modelselect] external switch anchor restore skipped: ${restoreErr?.message ?? restoreErr}`);
            }
          } else if (recon.restored) {
            // The host put the session back on a concrete model after a
            // successful restore: the anchor cannot stick in this episode.
            recon.restored = false;
          }
          if (!recon.restored) {
            // A previous external concrete switch already happened; allow
            // another one only when there are still untried candidates.
            // The normal chain/attempt/tried guards below bound the walk.
            if (recon.switched) {
              const prevTried = triedFor(sessionID) || [];
              const prevAvailability = await currentAvailability({ force: true, sessionID });
              const prevPicked = await resolveSessionPick(sessionID, {
                preference,
                availability: prevAvailability,
                tried: prevTried,
                media: lastMedia.get(sessionID) ?? [],
                requireRosetta: isRosettaVirtualId(virtualId),
              }).catch(() => null);
              const prevChain = Array.isArray(prevPicked?.chainAll) ? prevPicked.chainAll : [];
              const prevTriedSet = new Set(prevTried.map((t) => normalizeRef(t)).filter(Boolean));
              // The concrete switch we already made is not a viable next option
              // when the host keeps bouncing us off it.
              if (recon.lastSwitchedRef) prevTriedSet.add(normalizeRef(recon.lastSwitchedRef));
              const hasNext = prevChain.some((r) => !prevTriedSet.has(normalizeRef(r)));
              if (!hasNext) {
                await emitFailoverReport(event, sessionID, prevTried, null, { chainAll: prevChain, excluded: Array.isArray(prevPicked?.excluded) ? prevPicked.excluded : [], attempted: failoverAttempts.get(sessionID) || 0 });
                return;
              }
            }
            externalForcedConcrete = true;
            isVirtual = false;
          }
        }
      }
      if (isVirtual && virtualId && !virtualSessions.has(sessionID) && !isVirtualRef(event.model)) {
        if (readModelselectDisabled(cacheDir, sessionID)) return;
        try {
          await ctx.session.switchModel({
            sessionID,
            model: { providerID: VIRTUAL_PROVIDER, id: virtualId },
          });
          virtualSessions.add(sessionID);
          virtualIds.set(sessionID, virtualId);
        } catch (restoreErr) {
          if (opts.verbose) console.log(`[modelselect] auto anchor restore skipped: ${restoreErr?.message ?? restoreErr}`);
          // Keep the explicit next-candidate fallback if virtual routing cannot
          // be restored on this host — but never for rosetta, which stays
          // virtual and re-resolves through the proxy.
          if (!rosetta) isVirtual = false;
        }
      }
      const where = sessionTask(sessionID);
      const taskType = where
        ? where.taskType
        : (
            await resolveTask({
              sessionID,
              text: prompts.get(sessionID) ?? '',
              files: promptFiles.get(sessionID) ?? [],
              agent: undefined,
              assistantSnippet: '',
            })
          ).taskType;
      const media =
        lastMedia.get(sessionID) ??
        (where && where.prev && Array.isArray(where.prev.media) ? where.prev.media : []);
      const tried = triedFor(sessionID) || [];
      const triedSet = new Set(tried.map((t) => normalizeRef(t)).filter(Boolean));
      const effectiveTaskType = taskTypeForVirtualId(virtualId, taskType);
      const availability = await currentAvailability({ force: true, sessionID });
      const resolveWithTried = async (skip) => resolveModel({
        taskType: effectiveTaskType,
        opts: { ...opts, autoPreference: preference },
        cacheDir,
        media,
        capabilitiesFor: liveCapabilitiesFor,
        catalog,
        registry,
        availability,
        tried: skip,
        requireRosetta: isRosettaVirtualId(virtualId),
      });
      let picked = await resolveWithTried(tried);
      const ordered = orderFailoverChain(
        picked.chainAll,
        String(armed.ref ?? '').split('/')[0],
      );
      const next = nextCandidate(ordered.map((ref) => ({ ref })), tried);
      let chosen = next && normalizeRef(next.ref);
      let fallbackUsed = false;
      const chainAll = Array.isArray(picked.chainAll) ? picked.chainAll : [];
      const excluded = Array.isArray(picked.excluded) ? picked.excluded : [];
      const reportMeta = () => ({ chainAll, excluded, attempted: attempts });
      if (forcedRef) {
        // Dispatch the exact trigger ref whose rate-limit window we waited for,
        // in rate-limit end order, with its endpoint/protocol metadata.
        const key = normalizeRef(forcedRef);
        const chainIdx = chainAll.findIndex((r) => normalizeRef(r) === key);
        if (chainIdx >= 0) {
          picked = await resolveWithTried(tried.concat(chainAll.slice(0, chainIdx)));
          if (normalizeRef(picked.model) !== key) {
            picked = { ...picked, model: key, endpoint: null, endpointPath: null };
          }
        } else {
          picked = { ...picked, model: key, endpoint: null, endpointPath: null };
        }
        chosen = key;
      }
      if (!forcedRef && attempts >= maxFailoverAttempts) {
        // Episode cap reached before chain exhaustion: degraded
        // exhaustion report with attempted/remaining counts, no
        // fallbackModel selection and no further walk (archived
        // fluid-failover design). The original error surfaces.
        if (await maybeRateLimitWaitRetry(event, sessionID, armed)) return;
        const remaining = chainAll.filter((r) => !triedSet.has(normalizeRef(r))).length;
        if (opts.verbose) console.log(`[modelselect] failover cap (${maxFailoverAttempts}) reached session=${sessionID}`);
        await emitFailoverReport(event, sessionID, tried, null, { ...reportMeta(), remaining, degraded: true });
        return;
      }
      if (!chosen) {
        // No catalog candidate survives. Only now may the configured default
        // fallback run, and only if it is not already tried/unavailable.
        const fallbackModel = normalizeRef(opts.fallbackModel || '');
        const fallbackParts = fallbackModel ? splitModelRef(fallbackModel) : null;
        const fallbackAvailable = Boolean(
          fallbackModel &&
          !triedSet.has(fallbackModel) &&
          !inventoryRejects(availability, fallbackModel) &&
          fallbackParts &&
          fallbackParts.providerID &&
          fallbackParts.id,
        );
        const reportMetaValue = reportMeta();
        if (fallbackAvailable) {
          // Emit the complete chain BEFORE dispatching fallbackModel.
          await emitFailoverReport(event, sessionID, tried, fallbackModel, reportMetaValue);
          picked = {
            ...picked,
            model: fallbackModel,
            endpoint: null,
            endpointPath: null,
            source: `${picked.source}+fallback`,
            chainAll: [],
          };
          chosen = fallbackModel;
          fallbackUsed = true;
        } else {
          // Chain exhausted: before surfacing the error, wait out short
          // rate-limit windows and retry their trigger refs in expiry order.
          if (await maybeRateLimitWaitRetry(event, sessionID, armed)) return;
          if (opts.verbose) console.log(`[modelselect] failover exhausted (no candidate left) session=${sessionID}`);
          await emitFailoverReport(event, sessionID, tried, null, reportMetaValue);
          return;
        }
      }
      if (!fallbackUsed) {
        // `ordered` may have moved a later chain row to the front (different
        // provider). Re-resolve with every earlier *chain* row skipped so the
        // chosen ref is the pick and its endpoint/protocol metadata is correct.
        const chainIdx = chainAll.findIndex((r) => normalizeRef(r) === chosen);
        if (chainIdx > 0) {
          picked = await resolveWithTried(tried.concat(chainAll.slice(0, chainIdx)));
        }
      }
      const ref = splitModelRef(picked.model);
      const pick = {
        providerID: ref.providerID,
        id: ref.id,
        endpoint: picked.endpoint ?? null,
        endpointPath: picked.endpointPath ?? null,
        think: picked.think ?? null,
        media: picked.media ?? lastMedia.get(sessionID) ?? [],
      };
      if (readModelselectDisabled(cacheDir, sessionID)) return;
      if (isVirtual) {
        setVirtualPick(sessionID, pick);
        if (virtualId) await syncVirtualApiFor(pick, virtualId, sessionID);
        writePickStatus(sessionID, picked, { sourceSuffix: '+failover', taskType, media, refusalSource: armed.refusalSource ?? null });
      } else {
        // Explicit-model session: the runner dispatches natively, so persist
        // the next candidate as the session model before forcing the retry.
        // Without switchModel there is no way to move this session off the
        // rejected model, so leave the decision untouched and let the error
        // surface instead of looping on the same dead ref.
        if (readModelselectDisabled(cacheDir, sessionID)) return;
        let landed = false;
        try {
          await ctx.session.switchModel({
            sessionID,
            model: { providerID: pick.providerID, id: pick.id },
          });
          landed = true;
        } catch (switchErr) {
          if (opts.verbose) console.log(`[modelselect] failover switch skipped: ${switchErr?.message ?? switchErr}`);
        }
        if (!landed) {
          await emitFailoverReport(event, sessionID, tried, null, reportMeta());
          return;
        }
        if (readModelselectDisabled(cacheDir, sessionID)) return;
        const prev = where && where.prev ? where.prev : {};
        // Keep auto provenance in sync when this failover moves a session
        // that originally came from a virtual anchor: the next turn must
        // compare against the model we actually landed on. A forced switch
        // after a host-side move persists full fail-soft provenance, and the
        // session stops being virtual here (the host dispatches it natively).
        if (externalForcedConcrete && externalOrigin) {
          persistAutoFailSoft(sessionID, externalOrigin, pick);
          const recon = externalSwitchRecon.get(sessionID) || {};
          recon.switched = true;
          recon.lastSwitchedRef = `${pick.providerID}/${pick.id}`;
          externalSwitchRecon.set(sessionID, recon);
          virtualSessions.delete(sessionID);
          virtualIds.delete(sessionID);
        } else {
          updateAutoConcrete(sessionID, pick);
        }
        writeStatus(cacheDir, sessionID, {
          taskType,
          tier: picked.tier,
          model: picked.model,
          anchor: externalForcedConcrete ? null : (typeof prev.anchor === 'string' ? prev.anchor : null),
          limits: effectiveLimitFor(picked.model),
          decision: typeof prev.decision === 'string' ? prev.decision : null,
          goOk: typeof prev.goOk === 'boolean' ? prev.goOk : (picked.goOk ?? null),
          think: picked.think ?? null,
          variant: null,
          freeExhausted: prev.freeExhausted ?? picked.freeExhausted ?? null,
          goPercent: picked.usage && typeof picked.usage.percent === 'number' ? picked.usage.percent : (typeof prev.goPercent === 'number' ? prev.goPercent : null),
          goLimited: picked.usage && typeof picked.usage.limited === 'boolean' ? picked.usage.limited : (typeof prev.goLimited === 'boolean' ? prev.goLimited : null),
          budgetLimited: picked.usage && typeof picked.usage.budgetLimited === 'boolean' ? picked.usage.budgetLimited : (typeof prev.budgetLimited === 'boolean' ? prev.budgetLimited : null),
          source: `${picked.source}+failover`,
          suggestOnly: opts.suggestOnly,
          refusalSource: prev.refusalSource ?? armed.refusalSource ?? null,
          media: picked.media ?? media ?? [],
        });
      }
      if (readModelselectDisabled(cacheDir, sessionID)) return;
      failoverAttempts.set(sessionID, attempts + 1);
      await emitFailoverReport(event, sessionID, tried, `${ref.providerID}/${ref.id}`, reportMeta());
      event.decision = { retry: true, delay: 0 };
      if (opts.verbose) {
        console.log(`[modelselect] chain failover ${armed.ref} → ${ref.providerID}/${ref.id} (${attempts + 1}) session=${sessionID} tried=${tried.length}`);
      }
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] chain failover retry skipped: ${err?.message ?? err}`);
      // Never blindly retry the failed ref. With no proven next candidate,
      // emit the full known chain and leave the original error to surface.
      await emitFailoverReport(event, sessionID, triedFor(sessionID) || [], null, {});
    }
  }

  // Register a free-side exhaustion: latch the observation PER MODEL
  // (quota 12h / rate limit 1h) and refresh routing.json immediately, then
  // arm the session's failover (virtual or explicit).
  async function noteFreeExhaustion(sessionID, ref, detail, kind = 'exhaustion') {
    const rid = ref && (ref.id ?? ref.modelID);
    const refName = ref && rid ? `${ref.providerID}/${rid}` : '';
    // A 429 is account-wide: the free tier limits the key, so every free
    // model is affected at once. Write ONE shared backoff entry (the legacy
    // global `'*'` latch) for 10 minutes instead of latching each model for
    // an hour; the model that triggered it stays in the detail.
    const shared = kind === 'rate-limit';
    markFreeQuota(cacheDir, {
      kind,
      model: shared ? null : refName || null,
      detail: shared && refName ? `${detail} (${refName})` : detail,
      triggerRef: shared && refName ? refName : null,
    });
    await syncRoutingNow();
    armFailover(sessionID, ref, kind === 'rate-limit' ? 'rate-limited' : 'exhausted');
  }

  console.log(
    `[modelselect] loaded (tier=${opts.tier} host=${host.host}/${host.source} virtual=${virtualRegistered ? 'on' : 'off'} proxy=${proxy ? `127.0.0.1:${proxy.port}` : 'off'} token-source=${opts.tokenSource || 'none'} announce=${opts.announce} verbose=${opts.verbose} suggestOnly=${opts.suggestOnly})`,
  );

  await registerSessionHook('prompt', async (event) => {
    try {
      // Sync OpenChamber routing before every question (router-sync
      // toggle applies inside syncRoutingNow), then gate on the virtual
      // pick: only virtual `auto` sessions announce — any other model is
      // the user's hands-off choice. First turn on a virtual pick can
      // miss this (the prompt hook runs before the context hook marks
      // the session); the announce then lands on the next turn instead.
      await syncRoutingNow();
      // A new user prompt starts a fresh failover episode in memory: clear
      // the attempt count and arms. The persisted failed-ref ledger is NOT
      // cleared here — only its short TTL expires those exclusions — so the
      // same broken models are not re-walked on every prompt.
      if (event.sessionID) {
        // Our own auto re-send keeps its wait alive (it is the restart the
        // wait is watching); any other prompt is the user taking back over.
        if (autoResend.has(event.sessionID)) autoResend.delete(event.sessionID);
        else cancelWait(event.sessionID, 'new-prompt');
        clearTried(event.sessionID);
        translationBlocked.delete(event.sessionID);
        failureReasons.delete(event.sessionID);
        failoverAttempts.delete(event.sessionID);
        failoverArmed.delete(event.sessionID);
        rateLimitRetryDone.delete(event.sessionID);
        rateLimitRetryArm.delete(event.sessionID);
        interceptStatusSignature.delete(event.sessionID);
        // The retry arms belong to the episode too: a stale arm from the
        // previous prompt must not swallow a fresh miss on this one.
        protocolRetry.delete(event.sessionID);
        externalSwitchRecon.delete(event.sessionID);
        for (const key of catalogMissRetry.keys()) {
          if (key.startsWith(`${event.sessionID}|`)) catalogMissRetry.delete(key);
        }
      }
      if (!virtualSessions.has(event.sessionID)) return;
      // v2 event: { sessionID, messageID, prompt: { text, files?, agents? },
      // delivery }. `event.agent` does not exist here — the agent tag comes
      // from prompt mentions (best-effort; undefined when absent).
      const text = promptTextFromPrompt(event.prompt);
      const files = filesFromPrompt(event.prompt);
      const agent = agentFromPrompt(event.prompt) ?? event.agent;
      if (text.trim() && event.sessionID) prompts.set(event.sessionID, text);
      if (event.sessionID) promptFiles.set(event.sessionID, files);
      const mediaReq = collectMedia({ files });
      if (event.sessionID) lastMedia.set(event.sessionID, mediaReq);
      const resolved = await maybeAnnounce(event, text, { files, agent, media: mediaReq });
      // Pre-sync the virtual entry's wire protocol ahead of the context
      // hook: the runner may pin the dispatch route before the per-turn
      // re-point lands, so a synced api here gives the context reload a
      // head start (turn 2+; turn 1 runs before the session is marked
      // virtual). Reuses the announce resolution when there is one so a
      // turn pays at most one Jev refinement. Trial mode changes nothing.
      if (!opts.suggestOnly && text.trim() && event.sessionID) {
        try {
          let pick = null;
          let virtualId = virtualIds.get(event.sessionID);
          if (resolved && resolved.picked) {
            const ref = splitModelRef(resolved.picked.model);
            pick = { providerID: ref.providerID, id: ref.id, endpoint: resolved.picked.endpoint ?? null, endpointPath: resolved.picked.endpointPath ?? null, think: resolved.picked.think ?? null };
            virtualId = resolved.virtualId ?? virtualId;
          } else if (opts.announce === 'off') {
            const { taskType } = await resolveTask({ sessionID: event.sessionID, text, files, agent });
            const picked = await resolveModel({
              taskType: taskTypeForVirtualId(virtualId, taskType),
              opts: { ...opts, autoPreference: preferenceForVirtualId(virtualId, opts.autoPreference) },
              cacheDir,
              media: lastMedia.get(event.sessionID) ?? collectMedia({ files }),
              capabilitiesFor: liveCapabilitiesFor,
              catalog,
              registry,
              availability: await currentAvailability({ sessionID: event.sessionID }),
              tried: triedFor(event.sessionID),
              requireRosetta: isRosettaVirtualId(virtualId),
            });
            const ref = splitModelRef(picked.model);
            pick = { providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null };
          }
          if (pick && virtualId) await syncVirtualApiFor(pick, virtualId, event.sessionID);
        } catch {
          // best-effort: the context hook syncs again before dispatch
        }
      }
    } catch {
      // never break the session
    }
  });

  await registerSessionHook('context', async (event) => {
    try {
      const sessionID = event.sessionID;
      // A wait is only valid while the session still sits on the model (or
      // chain) it was armed for; anything else is somebody moving it by hand.
      if (sessionID) checkWaitModelSwitch(sessionID, event.model);
      // Track the virtual pick BEFORE the routing gate: a virtual model
      // IS the switch (the picker selects routing per session), and the
      // free-exhaustion paths consult virtualSessions because their
      // http/retry events carry the virtual ref while the real pick lives
      // in lastVirtualPick.
      let virtual = isVirtualRef(event.model);
      let virtualId = virtual ? event.model.id : null;
      // Deprecation notice for legacy anchors.
      if (virtual && sessionID && (virtualId === VIRTUAL_FREE || virtualId === VIRTUAL_GO) && !deprecatedAnchorWarned.has(sessionID)) {
        deprecatedAnchorWarned.add(sessionID);
        console.warn(`[modelselect] ${VIRTUAL_PROVIDER}/${virtualId} is deprecated; migrate to ${VIRTUAL_PROVIDER}/auto-rosetta or a specialized anchor.`);
      }
      const autoOrigin = sessionID ? activeAutoOrigin(sessionID) : null;
      const sessionDisabled = sessionID ? readModelselectDisabled(cacheDir, sessionID) : false;
      if (sessionDisabled) {
        if (sessionID) {
          virtualSessions.delete(sessionID);
          virtualIds.delete(sessionID);
        }
        if (virtual && sessionID && typeof ctx.session?.switchModel === 'function') {
          const concrete = lastVirtualPick.get(sessionID) || null;
          let ref = concrete && concrete.providerID && concrete.id
            ? { providerID: concrete.providerID, id: concrete.id }
            : null;
          if (!ref) {
            try {
              const fs = require('node:fs');
              const st = JSON.parse(fs.readFileSync(statusFile(cacheDir, sessionID), 'utf8'));
              if (st && typeof st.model === 'string' && st.model.includes('/')) {
                const split = splitModelRef(st.model);
                if (split && split.providerID && split.id && !isVirtualRef(split)) ref = split;
              }
            } catch {
              // no status
            }
          }
          if (!ref && typeof opts.fallbackModel === 'string' && opts.fallbackModel.trim()) {
            const split = splitModelRef(opts.fallbackModel.trim());
            if (split && split.providerID && split.id && !isVirtualRef(split)) ref = split;
          }
          if (ref) {
            try {
              await ctx.session.switchModel({ sessionID, model: { providerID: ref.providerID, id: ref.id } });
              if (opts.verbose) console.log(`[modelselect] session disabled: switched off virtual anchor to ${ref.providerID}/${ref.id} session=${sessionID}`);
            } catch (switchErr) {
              if (opts.verbose) console.log(`[modelselect] session disabled: could not switch off virtual anchor: ${switchErr?.message ?? switchErr}`);
            }
          }
        }
        if (opts.verbose) console.log(`[modelselect] session disabled: routing skipped for session=${sessionID}`);
        await syncRoutingNow();
        return;
      }
      if (!virtual && autoOrigin) {
      if (
          autoOrigin.pendingReturn &&
          autoOrigin.concrete &&
          sameModelRef(event.model, autoOrigin.concrete)
        ) {
          // Restore to virtual anchor at prompt boundary after a landed
          // fail-soft turn. Distinguish success vs failure:
          // - If the turn did NOT fail (no failure recorded by response/retry
          //   hooks for that concrete ref), restore the anchor so the next
          //   turn re-resolves the chain from the virtual anchor.
          // - If the turn DID fail (failure was recorded), keep the
          //   failure-driven restore path below.
          const turnSuccessful = !autoOrigin.failed;
          if (turnSuccessful) {
            // Successful landed turn: restore anchor at prompt boundary.
            let returned = false;
            try {
              await ctx.session.switchModel({
                sessionID,
                model: { providerID: VIRTUAL_PROVIDER, id: autoOrigin.origin },
              });
              returned = true;
            } catch (returnErr) {
              if (opts.verbose) console.log(`[modelselect] auto origin restore skipped: ${returnErr?.message ?? returnErr}`);
            }
            if (returned) {
              clearTried(sessionID);
              failureReasons.delete(sessionID);
              failoverAttempts.delete(sessionID);
              fallbackExplained.delete(sessionID);
              protocolRetry.delete(sessionID);
              for (const key of catalogMissRetry.keys()) {
                if (key.startsWith(`${sessionID}|`)) catalogMissRetry.delete(key);
              }
              virtualSessions.add(sessionID);
              virtualIds.set(sessionID, autoOrigin.origin);
              autoReturned.add(sessionID);
              clearAutoOrigin(cacheDir, sessionID);
              virtual = true;
              virtualId = autoOrigin.origin;
              if (opts.verbose) console.log(`[modelselect] auto origin restored after successful turn: ${VIRTUAL_PROVIDER}/${autoOrigin.origin} session=${sessionID}`);
            }
            // A restore that did not switch keeps the provenance: the session
            // is still mid-episode and a later turn must be able to return to
            // modelselect/<origin>.
          } else if (isRosettaVirtualId(autoOrigin.origin)) {
            // Rosetta must manage all errors: even a failed landed turn
            // returns to the anchor so the next turn goes through the proxy.
            let returned = false;
            try {
              await ctx.session.switchModel({
                sessionID,
                model: { providerID: VIRTUAL_PROVIDER, id: autoOrigin.origin },
              });
              returned = true;
            } catch (returnErr) {
              if (opts.verbose) console.log(`[modelselect] rosetta anchor restore (failed landed turn) skipped: ${returnErr?.message ?? returnErr}`);
            }
            if (returned) {
              clearTried(sessionID);
              failureReasons.delete(sessionID);
              failoverAttempts.delete(sessionID);
              fallbackExplained.delete(sessionID);
              protocolRetry.delete(sessionID);
              for (const key of catalogMissRetry.keys()) {
                if (key.startsWith(`${sessionID}|`)) catalogMissRetry.delete(key);
              }
              externalSwitchRecon.delete(sessionID);
              virtualSessions.add(sessionID);
              virtualIds.set(sessionID, autoOrigin.origin);
              autoReturned.add(sessionID);
              clearAutoOrigin(cacheDir, sessionID);
              virtual = true;
              virtualId = autoOrigin.origin;
              if (opts.verbose) console.log(`[modelselect] rosetta anchor restored after failed landed turn: ${VIRTUAL_PROVIDER}/${autoOrigin.origin} session=${sessionID}`);
            }
          } else {
            // Failed landed turn: keep the existing failure-driven restore
            // path - the anchor will be restored on the next turn when the
            // session re-resolves from the virtual anchor. Provenance has to
            // SURVIVE this branch: erasing it here is what left failed
            // fail-soft sessions stranded on the concrete pick.
            if (opts.verbose) console.log(`[modelselect] failed landed turn: keeping failure-driven restore for session=${sessionID}`);
          }
          // Cleared only on a genuine return (above) or a user takeover
          // (below) — never on a failed fail-soft turn.
        } else if (isRosettaVirtualId(autoOrigin.origin)) {
          // Rosetta owns the session: a concrete host model means something
          // moved off the anchor (host fallback / external switch / fail-soft
          // landing that did not restore). Restore the rosetta anchor at the
          // prompt boundary so every turn is routed and every error is
          // managed by Rosetta. Do not clear provenance on a failed restore
          // — the next turn must try again.
          let returned = false;
          try {
            await ctx.session.switchModel({
              sessionID,
              model: { providerID: VIRTUAL_PROVIDER, id: autoOrigin.origin },
            });
            returned = true;
          } catch (returnErr) {
            if (opts.verbose) console.log(`[modelselect] rosetta anchor restore (external concrete) skipped: ${returnErr?.message ?? returnErr}`);
          }
          if (returned) {
            clearTried(sessionID);
            failureReasons.delete(sessionID);
            failoverAttempts.delete(sessionID);
            fallbackExplained.delete(sessionID);
            protocolRetry.delete(sessionID);
            for (const key of catalogMissRetry.keys()) {
              if (key.startsWith(`${sessionID}|`)) catalogMissRetry.delete(key);
            }
            externalSwitchRecon.delete(sessionID);
            virtualSessions.add(sessionID);
            virtualIds.set(sessionID, autoOrigin.origin);
            autoReturned.add(sessionID);
            clearAutoOrigin(cacheDir, sessionID);
            virtual = true;
            virtualId = autoOrigin.origin;
            if (opts.verbose) console.log(`[modelselect] rosetta anchor restored from external concrete: ${VIRTUAL_PROVIDER}/${autoOrigin.origin} session=${sessionID}`);
          }
        } else if (!sameModelRef(event.model, autoOrigin.concrete)) {
          // A different real model means the user took over: forget the
          // auto episode and leave the hands-off choice alone.
          clearAutoOrigin(cacheDir, sessionID);
        }
      }
      if (sessionID) {
        if (virtual) {
          virtualSessions.add(sessionID);
          virtualIds.set(sessionID, virtualId);
          rememberVirtualOrigin(sessionID, virtualId);
        } else {
          virtualSessions.delete(sessionID);
          virtualIds.delete(sessionID);
        }
      }
      // Sync OpenChamber routing first (fresh categories for this turn,
      // router-sync toggle inside syncRoutingNow), then gate on the
      // virtual pick — any other model is the user's hands-off choice.
      await syncRoutingNow();
      // Usage snapshot for the Models-pane usage-status bar (best-effort,
      // fire-and-forget: throttled to one fetch per 60s, never blocks the
      // turn). Local `GET /api/experimental/usage/limits` first, Zen
      // fallback via the probe token.
      try {
        refreshUsageLimits(cacheDir, { token: opts.token, usageUrl: opts.usageUrl }).then(
          () => {},
          () => {},
        );
      } catch {
        // never break the turn
      }
      // A retried turn that succeeded leaves its protocol arm behind;
      // without expiry that stale arm would swallow the next independent
      // mismatch, so arms older than the retry window are forgotten here
      // (the retry hook applies the same TTL when consuming).
      if (sessionID && protocolRetry.has(sessionID)) {
        try {
          if (Date.now() - protocolRetry.get(sessionID) > PROTOCOL_RETRY_TTL_MS) {
            protocolRetry.delete(sessionID);
          }
        } catch {
          // never break the turn
        }
      }
      if (!virtual) {
        if (opts.verbose) console.log(`[modelselect] not ${VIRTUAL_PROVIDER}/*: routing skipped for session=${sessionID}`);
        return;
      }
      // Virtual sessions only: the plugin owns the pick here. The virtual
      // model pins the preference — the global autoPreference is only the
      // fallback for non-virtual resolutions (announce, status reads).
      const prompt = prompts.get(sessionID) ?? promptTextFromMessages(event.messages);
      const assistantSnippet = lastAssistantSnippet(event.messages, 1000);
      // Media requested this turn: prompt attachments (cached from the
      // prompt hook — the context event carries no `files`) plus non-text
      // message parts (images/files already in history).
      const mediaReq = collectMedia({
        files: promptFiles.get(sessionID) ?? [],
        parts: event.messages,
      });
      if (sessionID) lastMedia.set(sessionID, mediaReq);
      const { taskType, decision } = await resolveTask({
        sessionID,
        text: prompt,
        files: promptFiles.get(sessionID) ?? [],
        agent: event.agent,
        assistantSnippet,
      });
      const effectiveOpts = { ...opts, autoPreference: preferenceForVirtualId(virtualId, opts.autoPreference) };
      // Rosetta sticky: keep the pinned upstream across turns; only
      // re-resolve when it becomes unusable. The switch then flows through
      // the failover report (summary + details in chat).
      const stickyRosetta = isRosettaVirtualId(virtualId) ? lastVirtualPick.get(sessionID) || null : null;
      const stickyAvailability = stickyRosetta ? await currentAvailability({ sessionID }) : null;
      const stickyUsable =
        stickyRosetta &&
        rosettaPickUsable(stickyRosetta, { availability: stickyAvailability, tried: triedFor(sessionID), mediaReq });
      let picked;
      let ref;
      let key;
      let useNote = '';
      if (stickyUsable) {
        ref = { providerID: stickyRosetta.providerID, id: stickyRosetta.id };
        key = `${ref.providerID}/${ref.id}`;
        const prev = sessionTask(sessionID)?.prev || {};
        // A pick landed by failover keeps its `+failover` provenance and must
        // never gain a sticky tag on the following reuse turn.
        const stickySourceBase = String(prev.source ?? 'config').replace(/(?:\+rosetta-sticky)+$/, '');
        picked = {
          model: key,
          endpoint: stickyRosetta.endpoint ?? null,
          endpointPath: stickyRosetta.endpointPath ?? null,
          think: stickyRosetta.think ?? null,
          media: stickyRosetta.media ?? mediaReq,
          taskType,
          tier: typeof prev.tier === 'string' ? prev.tier : opts.tier,
          source: /(?:^|\+)failover(?:\+|$)/.test(stickySourceBase) ? stickySourceBase : `${stickySourceBase}+rosetta-sticky`,
          goOk: prev.goOk ?? null,
          freeExhausted: prev.freeExhausted ?? null,
          usage: null,
          cost: typeof stickyRosetta.cost === 'number' ? stickyRosetta.cost : null,
          chainPos: Number.isFinite(stickyRosetta.chainPos) ? stickyRosetta.chainPos : null,
          chainLen: Number.isFinite(stickyRosetta.chainLen) ? stickyRosetta.chainLen : null,
        };
        useNote = '';
        if (opts.verbose) {
          console.log(`[modelselect] rosetta sticky reuse ${key} session=${sessionID}`);
        }
      } else {
        const fresh = await resolveModel({ taskType: taskTypeForVirtualId(virtualId, taskType), opts: effectiveOpts, cacheDir, media: mediaReq, capabilitiesFor: liveCapabilitiesFor, catalog, registry, availability: stickyAvailability || await currentAvailability({ sessionID }), tried: triedFor(sessionID), requireRosetta: isRosettaVirtualId(virtualId) });
        picked = fresh;
        ref = splitModelRef(picked.model);
        key = `${ref.providerID}/${ref.id}`;
        useNote = usageNote(picked.usage ?? null);
      }
      writeStatus(cacheDir, sessionID ?? 'default', {
        taskType: picked.taskType,
        tier: picked.tier,
        model: picked.model,
        anchor: virtualId ? VIRTUAL_PROVIDER + '/' + virtualId : null,
        limits: effectiveLimitFor(picked.model),
        decision,
        goOk: picked.goOk ?? null,
        think: picked.think ?? null,
        variant: normalizeThink(event.model && event.model.variant),
        freeExhausted: picked.freeExhausted ?? null,
        goPercent: picked.usage && typeof picked.usage.percent === 'number' ? picked.usage.percent : null,
        goLimited: picked.usage && typeof picked.usage.limited === 'boolean' ? picked.usage.limited : null,
        budgetLimited: picked.usage && typeof picked.usage.budgetLimited === 'boolean' ? picked.usage.budgetLimited : null,
        source: `${picked.source}${autoReturned.delete(sessionID) ? '+auto-return' : ''}`,
        suggestOnly: opts.suggestOnly,
        media: picked.media ?? mediaReq,
      });
      if (opts.suggestOnly) {
        // Trial mode: resolve everything but change nothing.
        const current =
          event.model && typeof event.model === 'object'
            ? `${event.model.providerID}/${event.model.id}`
            : '?';
        console.log(
          `[modelselect] (suggest-only) task=${picked.taskType} tier=${picked.tier} would-select=${key} current=${current} decision=${decision}${useNote ? ` (${useNote})` : ''}`,
        );
        // Still record the pick: aux requests (title/…) on a virtual
        // session need a dispatchable ref even in trial mode.
        if (virtual && sessionID) setVirtualPick(sessionID, { providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null, media: picked.media ?? mediaReq, cost: typeof picked.cost === 'number' ? picked.cost : null, chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null, chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null });
        return;
      }
      // The session stays on its virtual anchor for its whole life:
      // event.model is never mutated to the real pick (that would dispatch
      // past the proxy on the wrong driver) and nothing is ever persisted.
      // The `http.request` hook stamps the pick into routing headers +
      // body, and the proxy forwards it to the real base.
      if (virtual && sessionID) setVirtualPick(sessionID, { providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null, media: picked.media ?? mediaReq, cost: typeof picked.cost === 'number' ? picked.cost : null, chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null, chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null });
      // Point THIS virtual model's catalog `api` at the pick's protocol
      // before the runner resolves the model (per-model wanted state —
      // the two virtual models route independently).
      await syncVirtualApiFor({ providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null }, virtualId, sessionID);
      if (opts.verbose) {
        console.log(
          `[modelselect] task=${picked.taskType} tier=${picked.tier} model=${key} decision=${decision} (virtual ${VIRTUAL_PROVIDER}/${virtualId})`,
        );
      }
    } catch (err) {
      console.error(`[modelselect] keeping current model: ${err?.message ?? err}`);
    }
  });

  // A stored pick is unusable when it is freshly latched. A per-model entry
  // (auth, paid-limit, quota) always counts; the legacy global '*' entry is the
  // shared free-side 429 backoff, so it only counts for a free-side pick.
  // Aux/warm requests have no retry hook to move off a dead ref, and the
  // http.request guard below must not replay one either.
  function pickLatched(pick) {
    if (!pick || !pick.providerID || !pick.id) return false;
    const ref = `${pick.providerID}/${pick.id}`;
    const fresh = latchEntries(readFreeQuota(cacheDir)).filter((e) => freeQuotaFresh(e));
    if (!fresh.length) return false;
    if (fresh.some((e) => e.key !== '*' && latchKeyApplies(e.key, ref))) return true;
    return isFreeModelRef(pick, readModelTable(cacheDir)) && fresh.some((e) => latchKeyApplies(e.key, ref));
  }

  // Auxiliary requests (title/compaction/generate) bypass the `context`
  // hook. They keep the session's virtual anchor untouched — mutating
  // `event.model` to the real pick would dispatch past the proxy — and
  // the `http.request` hook below stamps the routing headers from the
  // pick recorded here. The on-the-spot resolve primes `lastVirtualPick`
  // for title-first sessions. Non-virtual sessions keep their own models
  // here, as before.
  for (const aux of ['title', 'compaction', 'generate']) {
    await registerSessionHook(aux, async (event) => {
      try {
        const sessionID = event.sessionID;
        if (!sessionID || !isVirtualRef(event.model)) return;
        if (readModelselectDisabled(cacheDir, sessionID)) return;
        const virtualId = event.model.id;
        virtualIds.set(sessionID, virtualId);
        let pick = lastVirtualPick.get(sessionID);
        // A latched pick must never be dispatched again: the latch is the
        // evidence that this ref just failed (quota, auth, paid limit), and
        // an aux request has no retry hook to move off it. Re-resolve under
        // the fresh latch instead of syncing the dead pick. The same holds for
        // a pick the proxy could not translate for this session's request
        // shape (recorded by the http.response hook): retrying it unchanged
        // only repeats the failure.
        const blocked = translationBlocked.get(sessionID);
        const pickRef = pick && pick.providerID && pick.id ? normalizeRef(`${pick.providerID}/${pick.id}`) : '';
        const translationBlockedPick = Boolean(pickRef && blocked && blocked.has(pickRef));
        if (!pick || pickLatched(pick) || translationBlockedPick) {
          const mediaReq = lastMedia.get(sessionID) ?? collectMedia({ files: promptFiles.get(sessionID) ?? [] });
          // Title/rename, generate and compaction are exactly the work the
          // `small-model` task exists for. Don't inherit the main turn's
          // task (or the generic default) for these auxiliary calls.
          const taskType = 'small-model';
          const tried = [...(triedFor(sessionID) || [])];
          if (translationBlockedPick && !tried.includes(pickRef)) tried.push(pickRef);
          const picked = await resolveModel({
            taskType,
            opts: { ...opts, autoPreference: preferenceForVirtualId(virtualId, opts.autoPreference) },
            cacheDir,
            media: mediaReq,
            capabilitiesFor: liveCapabilitiesFor,
            catalog,
            registry,
            availability: await currentAvailability({ sessionID }),
            tried,
          });
          const ref = splitModelRef(picked.model);
          pick = { providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null, media: picked.media ?? mediaReq, cost: typeof picked.cost === 'number' ? picked.cost : null, chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null, chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null };
          setVirtualPick(sessionID, pick);
        }
        // Aux requests dispatch through the same route machinery — apply
        // the pick's protocol before the runner resolves the model.
        await syncVirtualApiFor(pick, virtualId, sessionID);
      } catch {
        // never break the session
      }
    });
  }

  // Virtual routing headers: the session always dispatches on its virtual
  // anchor (the proxy owns that endpoint), so every physical attempt gets
  // the live pick stamped into `x-modelselect-*` headers + body, where the
  // proxy forwards it to the real base. Resolves on the spot when no pick
  // exists yet and re-resolves when the stored pick just hit a fresh
  // exhaustion latch, so every physical attempt (including armed retries,
  // which do not re-run the context hook) carries a live decision. All
  // picks flow through the same proxy whatever their provider — sessions
  // never leave virtual mode. Non-virtual sessions are untouched.
  async function routeVirtualRequest(event) {
    const sessionID = event && event.sessionID;
    if (sessionID && recordingSessions.has(sessionID)) {
      const e = recordingSessions.get(sessionID);
      if (e) e.requestStartAt = Date.now();
    }
    try {
      // Response-wins branch (OpenCode >= 2.4.4): another hook already
      // answered this model request. OpenCode consumes `event.response`;
      // leave the request, response, body, and transport untouched. Below
      // the floor the surface is absent, so this branch is skipped and the
      // normal proxy routing path runs instead. Only classification and the
      // outcome are logged — never a body or credential.
      if (hookResponseEnabled && event.response != null) {
        const decision = decideIntercept({ outcome: interceptOutcome(event) });
        if (decision.kind === 'intercept') {
          recordInterceptStatus(sessionID);
        }
        if (opts.verbose) {
          console.log(`[modelselect] hook response ${decision.kind} session=${sessionID || '-'} kind=${event.kind || '-'}`);
        }
        // An answered or unusable response must not start upstream
        // transport; a missing response (decline) never reaches this block.
        return;
      }
      if (!sessionID) return;
      const sessionModel = event.model && typeof event.model === 'object' ? event.model : null;
      if (!virtualSessions.has(sessionID) && !isVirtualRef(sessionModel)) return;
      if (readModelselectDisabled(cacheDir, sessionID)) return;
      const virtualId = isVirtualRef(sessionModel) ? sessionModel.id : virtualIds.get(sessionID) || null;
      if (virtualId) virtualIds.set(sessionID, virtualId);
      const preference = virtualId ? preferenceForVirtualId(virtualId, opts.autoPreference) : opts.autoPreference;
      let routingConfig = null;
      try { routingConfig = (await loadConfig(opts, cacheDir)).config; } catch {}
      let pick = lastVirtualPick.get(sessionID);
      // Re-resolve whenever the stored pick is latched, not only when it is a
      // free model: an auth/paid-limit latch on a paid pick is exactly as
      // unusable, and the aux/warm path never runs the retry hook that would
      // otherwise move off it.
      if (!pick || pickLatched(pick)) {
        const where = sessionTask(sessionID);
        const { taskType } = where
          ? { taskType: where.taskType }
          : await resolveTask({
              sessionID,
              text: prompts.get(sessionID) ?? '',
              files: promptFiles.get(sessionID) ?? [],
              agent: undefined,
              assistantSnippet: '',
            });
        const mediaReq = lastMedia.get(sessionID) ?? (where && where.prev && Array.isArray(where.prev.media) ? where.prev.media : []);
        const picked = await resolveModel({ taskType: taskTypeForVirtualId(virtualId, taskType), opts: { ...opts, autoPreference: preference }, cacheDir, media: mediaReq, capabilitiesFor: liveCapabilitiesFor, catalog, registry, availability: await currentAvailability({ sessionID }), tried: triedFor(sessionID), requireRosetta: isRosettaVirtualId(virtualId) });
        const ref = splitModelRef(picked.model);
        pick = { providerID: ref.providerID, id: ref.id, endpoint: picked.endpoint ?? null, endpointPath: picked.endpointPath ?? null, think: picked.think ?? null, media: picked.media ?? mediaReq, cost: typeof picked.cost === 'number' ? picked.cost : null, chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null, chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null };
        setVirtualPick(sessionID, pick);
        writePickStatus(sessionID, picked, { sourceSuffix: '+reresolve', taskType: taskTypeForVirtualId(virtualId, taskType), media: mediaReq });
      }
      // Catalog-miss guard: a ref absent from the runtime inventory can never
      // dispatch (OpenCode rejects it before any request). Skip it in this
      // session's tried history and resolve the next chain candidate. This is
      // not a quota latch and the session stays virtual. Without an inventory
      // answer the check is a no-op and behavior is unchanged.
      const liveAvailabilityNow = await currentAvailability({ sessionID });
      const failingRef = refString(pick);
      if (inventoryRejects(liveAvailabilityNow, failingRef) && !(triedFor(sessionID) || []).includes(failingRef)) {
        recordFailureReason(sessionID, failingRef, 'catalog-miss');
        markTried(sessionID, failingRef);
        recordModelMiss(cacheDir, failingRef, { source: 'http.request' });
        recordExclusion(cacheDir, {
          ref: failingRef,
          kind: 'catalog-miss',
          source: 'http.request',
          message: 'model not in runtime inventory',
        });
        try {
          const picked = await resolveSessionPick(sessionID, { preference, availability: await currentAvailability({ force: true, sessionID }) });
          const nextPick = pickFrom(picked, pick.media);
          if (refString(nextPick) !== failingRef) {
            pick = nextPick;
            setVirtualPick(sessionID, pick);
            writePickStatus(sessionID, picked, { sourceSuffix: '+catalog-miss' });
            await emitFailoverReport(event, sessionID, [failingRef], refString(nextPick));
            if (opts.verbose) console.log(`[modelselect] catalog miss ${failingRef} → ${refString(pick)} session=${sessionID}`);
          } else {
            await emitFailoverReport(event, sessionID, [failingRef], null);
          }
        } catch (err) {
          if (opts.verbose) console.log(`[modelselect] catalog-miss re-resolve skipped: ${err?.message ?? err}`);
        }
      }
      // Rosetta guard: an upstream protocol the proxy cannot translate can
      // never dispatch. Treat like a catalog miss (stay virtual, report the
      // switch in chat) rather than letting it fail on the wire. Eligibility
      // is the SAME protocol-first rule as the resolver (`rosettaTarget`):
      // `custom` is a route, not a protocol, so a declared `chat` protocol is
      // translatable even on `/inference/custom/<conn_id>`.
      const rosettaEndpointOk = (p) => rosettaTarget(routingConfig, refString(p)).ok;
      if (isRosettaVirtualId(virtualId) && pick && !rosettaEndpointOk(pick)) {
        const badRef = refString(pick);
        if (!(triedFor(sessionID) || []).includes(badRef)) {
          recordFailureReason(sessionID, badRef, `unsupported target ${pick.endpoint ?? 'unknown'}`);
          markTried(sessionID, badRef);
          try {
            const picked = await resolveSessionPick(sessionID, {
              preference,
              availability: await currentAvailability({ force: true, sessionID }),
              requireRosetta: isRosettaVirtualId(virtualId),
            });
            const nextPick = pickFrom(picked, pick.media);
            if (refString(nextPick) !== badRef && rosettaEndpointOk(nextPick)) {
              pick = nextPick;
              setVirtualPick(sessionID, pick);
              writePickStatus(sessionID, picked, { sourceSuffix: '+rosetta-unsupported' });
              await emitFailoverReport(event, sessionID, [badRef], refString(nextPick));
            } else {
              await emitFailoverReport(event, sessionID, [badRef], null);
            }
          } catch (err) {
            if (opts.verbose) console.log(`[modelselect] rosetta unsupported re-resolve skipped: ${err?.message ?? err}`);
          }
        }
      }
      // Re-assert this virtual model's protocol (covers armed retries,
      // which do not re-run the context hook, and picks stored without
      // an endpoint).
      if (virtualId) await syncVirtualApiFor(pick, virtualId, sessionID);
      // Fail-closed stamping (choice, P7): when header stamping or the
      // body rewrite fails such that the outgoing request would carry a
      // virtual `body.model` without reliable routing headers, the proxy
      // would treat it as a stateless small-model call and misroute it.
      // Fail closed with an explicit local error (and a local 502
      // `event.response` for hosts that honor it) instead of silently
      // returning. The one deliberate exception is an unreadable/non-JSON
      // body AFTER the routing headers landed: the proxy routes stamped
      // requests by those headers (and rewrites a parsed body itself), so
      // returning there cannot become a stateless misroute.
      const failClosedStamp = (stage, cause) => {
        const err = new Error(`[modelselect] routing stamp failed (${stage}): ${cause?.message ?? cause}`);
        err.code = 'MODELSELECT_STAMP_FAILED';
        try {
          event.response = new Response(
            JSON.stringify({ error: { message: err.message, code: err.code } }),
            { status: 502, headers: { 'content-type': 'application/json' } },
          );
        } catch {
          // response surface unavailable: the throw below still fails closed
        }
        throw err;
      };
      // Headers first: the proxy refuses to forward blind, so routing
      // metadata must land even when the body can't be rewritten. An
      // event with no request at all cannot dispatch anything, so there
      // is nothing to misroute — leave it alone (never-throws contract).
      if (!event.request || !event.request.headers) return;
      const stampRoutingHeaders = (headers) => {
        headers.set(HEADER_PROVIDER, pick.providerID);
        headers.set(HEADER_MODEL, pick.id);
        if (pick.endpoint) headers.set(HEADER_ENDPOINT, pick.endpoint);
        else headers.delete(HEADER_ENDPOINT);
        if (pick.endpointPath) headers.set(HEADER_ENDPOINT_PATH, pick.endpointPath);
        else headers.delete(HEADER_ENDPOINT_PATH);
        // `custom` names the partner route, not the wire protocol: stamp the
        // declared protocol so the proxy can translate custom-route partners
        // whose wire contract is chat/messages/google.
        const declaredProtocol = protocolFor(routingConfig, refString(pick)) ?? pick.protocol ?? null;
        if (declaredProtocol) headers.set(HEADER_PROTOCOL, declaredProtocol);
        else headers.delete(HEADER_PROTOCOL);
        if (virtualId) headers.set(HEADER_VIRTUAL, virtualId);
        else headers.delete(HEADER_VIRTUAL);
      };
      try {
        stampRoutingHeaders(event.request.headers);
      } catch (stampErr) {
        failClosedStamp('headers', stampErr);
      }
      const req = event.request;
      if (!req || typeof req.clone !== 'function') return; // headers above already route it
      let text;
      try {
        text = await req.clone().text();
      } catch {
        return; // headers stamped: proxy routes by headers, not stateless
      }
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return; // headers stamped: proxy routes by headers, not stateless
      }
      if (!body || typeof body !== 'object' || !VIRTUAL_MODELS.includes(body.model)) return;
      if (staleContinuation.has(sessionID)) {
        staleContinuation.delete(sessionID);
        if (body.previous_response_id != null) {
          delete body.previous_response_id;
          if (opts.verbose) {
            console.log('[modelselect] dropped stale Responses continuation after concrete failover');
          }
        }
      }
      body.model = pick.id;
      try {
        const next = new Request(req, { body: JSON.stringify(body) });
        // new Request copies headers, but re-stamp: the headers ARE the route.
        stampRoutingHeaders(next.headers);
        event.request = next;
      } catch (rewriteErr) {
        failClosedStamp('body-rewrite', rewriteErr);
      }
      if (opts.verbose) {
        console.log(`[modelselect] virtual route → ${pick.providerID}/${pick.id} (kind=${event.kind || '-'})`);
      }
    } catch (routeErr) {
      // Fail-closed stamp errors surface explicitly; everything else
      // stays never-break-the-session.
      if (routeErr && routeErr.code === 'MODELSELECT_STAMP_FAILED') throw routeErr;
      // never break the session
    } finally {
      // The runner has already resolved this attempt's route (URL + body +
      // decoder) by the time the hook runs, so the session's dispatch hold
      // has done its job: hand the virtual id's lock to any waiting peer.
      releaseVirtualDispatch(sessionID);
    }
  }
  await registerSessionHook('http.request', routeVirtualRequest);

  // Fail-soft: classify real failures (Zen has no quota endpoint to probe —
  // the failed request IS the check; free quota uses a 12h latch, transient
  // rate limiting a 1h latch in shared/freequota.js). Free failures latch
  // and arm the virtual session's failover; paid/external failures arm the
  // same cascade. Only agent-loop (`primary`) traffic flips: title/
  // compaction/generate calls keep their own models.
  await registerSessionHook('http.response', async (event) => {
    try {
      if (event.kind && event.kind !== 'primary') {
        // Aux/warm calls have no retry hook to move off a dead ref. A
        // translation failure is tied to the pick and this request shape, so
        // remember the pick: the aux hook re-resolves past it on the next
        // call instead of repeating the same failure unchanged.
        const auxRes = event.response;
        if (auxRes && typeof auxRes.status === 'number' && auxRes.status >= 400) {
          let auxText = '';
          try { auxText = await auxRes.clone().text(); } catch { auxText = ''; }
          const auxSynthetic = syntheticProxyInfoFromBody(auxText);
          if (auxSynthetic && auxSynthetic.kind === 'invalid-request' && event.sessionID) {
            const auxRef = normalizeRef(
              refString(refForFailure(event.sessionID, event.model, virtualSessions, lastVirtualPick)),
            );
            if (auxRef) {
              const blocked = translationBlocked.get(event.sessionID) || new Set();
              blocked.add(auxRef);
              translationBlocked.set(event.sessionID, blocked);
            }
          }
        }
        return;
      }
      // Backstop: this session's attempt already went out, so a hold it still
      // carries (a turn aborted between its sync and its dispatch) must not
      // keep a peer session waiting on the virtual id's lock. Normally the
      // `http.request` hook above already released it.
      releaseVirtualDispatch(event.sessionID);
      if (event.sessionID && readModelselectDisabled(cacheDir, event.sessionID)) return;
      const res = event.response;
      // Recorder observation (best-effort, never throw into session)
      try {
        if (event.sessionID && recordingSessions.has(event.sessionID)) {
          const entry = recordingSessions.get(event.sessionID);
          const media = lastMedia.get(event.sessionID);
          const mediaArr = Array.isArray(media) ? media : (media ? [media] : []);
          const st = (typeof res?.status === 'number') ? res.status : 0;
          const sessionTaskEntry = (typeof sessionTask === 'function' && event.sessionID) ? sessionTask(event.sessionID) : null;
           const taskTypeVal = sessionTaskEntry ? (sessionTaskEntry.taskType || sessionTaskEntry.prev?.taskType || 'general') : 'general';
          const pick = lastVirtualPick.get(event.sessionID) || null;
          const actualRef = normalizeRef(refForFailure(event.sessionID, event.model, virtualSessions, lastVirtualPick));
          if (entry.ref === null || entry.ref === undefined) {
            entry.ref = actualRef;
            try {
              const fs = require('node:fs');
              const ledger = readLedger(cacheDir, event.sessionID);
              if (ledger) {
                ledger.ref = actualRef ? String(actualRef) : ledger.ref;
                fs.writeFileSync(ledgerPath(cacheDir, event.sessionID), JSON.stringify(ledger), 'utf8');
              }
            } catch {}
          }
          appendEvent(cacheDir, event.sessionID, {
            at: Date.now(),
            ref: actualRef,
            actualRef: actualRef,
            status: st,
            taskType: taskTypeVal || 'general',
            media: mediaArr,
            latencyMs: entry.requestStartAt ? (Date.now() - entry.requestStartAt) : null,
            failureKind: st >= 400 ? 'http-error' : null,
            retry: Boolean(entry.ref && actualRef && actualRef !== entry.ref),
            think: pick && pick.think ? pick.think : null,
          });
        }
      } catch {}
      if (!res || typeof res.status !== 'number' || res.status < 400) return;
      // A session that fail-softed off an anchor must return to it on the
      // next turn if any physical attempt fails — quota or otherwise.
      noteAutoFailure(event.sessionID, refForFailure(event.sessionID, event.model, virtualSessions, lastVirtualPick));
      let text = '';
      let outcome = classifyFreeFailure(res.status, '');
      if (!outcome.exhausted) {
        try {
          text = await res.clone().text();
        } catch {
          // unreadable body -> status-only classification below
        }
      } else {
        // still may need body for catalog-miss check? quick peek only when cheap
        try { text = await res.clone().text(); } catch { text = ''; }
      }
      const ref = refForFailure(event.sessionID, event.model, virtualSessions, lastVirtualPick);
      const freeSide = isFreeModelRef(ref, readModelTable(cacheDir));
      // A synthetic proxy envelope carries the proxy's own verdict kind:
      // trust the stamp, never re-classify our "upstream error" wording
      // (that matched EXHAUST_BODY_RE and latched a generic 403/refusal
      // as 12h paid-limit). The proxy already latched via
      // onStatelessFailure, so a stamped decision never latches again.
      const synthetic = syntheticProxyInfoFromBody(text);
      const decision = synthetic
        ? {
            kind: stampedKindFor(synthetic.kind, freeSide, synthetic.perModel),
            latch: null,
            retry: true,
            refusalSource: synthetic.refusalSource ?? null,
          }
        : decideFailover({ status: res.status, bodyText: text, error: null, isFree: freeSide, serverVersion });
      const syntheticNote = synthetic && synthetic.upstreamStatus
        ? `upstream HTTP ${synthetic.upstreamStatus}${synthetic.upstreamCode ? ` (${synthetic.upstreamCode})` : ''}`
        : '';
      recordExclusion(cacheDir, {
        ref: refString(ref),
        kind: decision.kind,
        status: res.status,
        source: 'http.response',
        message: syntheticNote,
        body: text,
        until: decision.latch ? Date.now() + decision.latch.ttlMs : 0,
      });
      if (decision.kind === 'catalog-miss') {
        recordModelMiss(cacheDir, refString(ref), { source: 'http.response' });
        armFailover(event.sessionID, ref, 'catalog-miss');
        return;
      }
      if (decision.kind === 'unknown' || decision.kind === 'transport') {
        // No quota signal: let retry hook classify/arm to avoid false latches.
        return;
      }
      if (synthetic) {
        // Latch already written by the proxy (onStatelessFailure) with the
        // stamped kind/TTL; here we only arm the chain walk under that
        // same name — no second latch from the synthetic wording.
        armFailover(event.sessionID, ref, decision.kind === 'rate-limit' ? 'rate-limited' : decision.kind, decision.refusalSource);
        return;
      }
      if (freeSide && (decision.kind === 'rate-limit' || decision.kind === 'free-exhausted')) {
        await noteFreeExhaustion(
          event.sessionID,
          ref,
          `http ${res.status}`,
          decision.kind === 'rate-limit' ? 'rate-limit' : 'exhaustion',
        );
        return;
      }
      if (decision.latch) {
        const failedRef = refString(ref);
        if (failedRef && failedRef !== '/') {
          markFreeQuota(cacheDir, { model: failedRef, detail: `http ${res.status}`, kind: decision.latch.kind || 'paid-limit' });
          await currentAvailability({ force: true });
          await syncRoutingNow();
        }
      }
      if (decision.kind === 'protocol-mismatch') return;
      armFailover(event.sessionID, ref, decision.kind === 'rate-limit' ? 'rate-limited' : decision.kind, decision.refusalSource);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] free-exhaustion check skipped: ${err?.message ?? err}`);
    }
  });

  // One forced retry per classified failure: each failure re-arms, so the
  // cascade advances one chain candidate per attempt (60s TTL per arm,
  // MAX_FAILOVER_ATTEMPTS per episode) and stops when none is left. The
  // retried dispatch flows through the proxy again and re-resolves with the
  // fresh latch + tried history — the session model itself never moves.
  // Also the fallback when a failure arrives without a response we
  // classified.
  await registerSessionHook('retry', async (event) => {
    try {
      if (event.sessionID && readModelselectDisabled(cacheDir, event.sessionID)) return;
      // Any retry-hook error on an auto-derived concrete session requests
      // the next-turn return, including errors that never become an HTTP
      // response (catalog miss, protocol mismatch, nested provider error).
      noteAutoFailure(event.sessionID, event.model);
      // A classified failure (free exhaustion, paid quota, rate limit)
      // armed a failover. Re-resolve the whole chain past every ref this
      // session already failed on and force one more attempt on the next
      // candidate. Each subsequent failure re-arms, so the cascade walks
      // every available model until one works or all are exhausted.
      // Trigger refs queued by a bounded rate-limit wait take priority in
      // expiry order; each consumed ref forces one retry on that exact model.
      const queuedRateLimit = rateLimitRetryArm.get(event.sessionID);
      if (queuedRateLimit && queuedRateLimit.refs.length) {
        const nextRef = queuedRateLimit.refs.shift();
        if (!queuedRateLimit.refs.length) rateLimitRetryArm.delete(event.sessionID);
        failoverArmed.delete(event.sessionID);
        await forceFailoverRetry(event, queuedRateLimit.armed, nextRef);
        return;
      }
      const armed = failoverArmed.get(event.sessionID);
      if (armed !== undefined) {
        failoverArmed.delete(event.sessionID);
        // Consume FREE_RETRY_TTL_MS: an arm older than the window is
        // stale (its failure episode is over) and must not fire a
        // forced retry on an unrelated later error — drop it and let
        // this retry event fall through untouched.
        if (armIsStale(armed)) {
          if (opts.verbose) console.log(`[modelselect] stale failover arm dropped session=${event.sessionID}`);
          return;
        }
        await forceFailoverRetry(event, armed);
        return;
      }
      const err = event.error;
      // Catalog miss: OpenCode rejected the ref before dispatch because it
      // is not in the runtime's provider catalog (e.g.
      // `opencode/qwen3.8-flash` when only `opencode-go/qwen3.8-flash` is
      // served). No HTTP response exists to classify. Refresh the inventory,
      // skip that ref and force one retry on the next chain candidate. This
      // is NOT quota (never latch) and never leaves virtual mode.
      if (classifyModelMissing(err)) {
        const sessionID = event.sessionID;
        const autoOrigin = sessionID ? activeAutoOrigin(sessionID) : null;
        // Protocol fail-soft dispatches on a real concrete ref, but modelselect
        // still owns the episode when that ref is absent at runtime. Treat a
        // pending auto-origin like virtual mode so `Model unavailable` advances
        // to the next chain candidate instead of surfacing as a terminal error.
        const isVirtual = Boolean(
          sessionID && (virtualSessions.has(sessionID) || isVirtualRef(event.model) || autoOrigin),
        );
        if (opts.suggestOnly) return;
        // The error itself often names the exact ref (OpenCode's
        // ModelNotFoundError carries providerID/modelID); prefer it over the
        // session's stored pick, which may be stale after a catalog refresh.
        const errRef = err && (err.providerID || err.modelID) ? err : (err && err.error);
        const errRefStr = errRef && (errRef.providerID || errRef.modelID) ? refString(errRef) : '';
        const missingRef = errRefStr || refString(refForFailure(sessionID, event.model, virtualSessions, lastVirtualPick));
        if (!missingRef || missingRef === '/') return;
        const armKey = `${sessionID}|${missingRef}`;
        const armedAt = catalogMissRetry.get(armKey);
        // One retry per ref per window: a fresh arm means the retried attempt
        // already had its chance. A stale arm is replaced below.
        if (armedAt !== undefined && Date.now() - armedAt <= CATALOG_MISS_RETRY_TTL_MS) return;
        catalogMissRetry.set(armKey, Date.now());
        recordFailureReason(sessionID, missingRef, 'catalog-miss');
        markTried(sessionID, missingRef);
        recordModelMiss(cacheDir, missingRef, { source: 'retry' });
        recordExclusion(cacheDir, {
          ref: missingRef,
          kind: 'catalog-miss',
          source: 'retry',
          message: 'model not in runtime inventory',
        });
        protocolRetry.delete(sessionID);
        try {
          const virtualId =
            virtualIds.get(sessionID) ||
            (isVirtualRef(event.model) ? event.model.id : null) ||
            autoOrigin?.origin ||
            null;
          const preference = virtualId ? preferenceForVirtualId(virtualId, opts.autoPreference) : opts.autoPreference;
          // Re-resolving a concrete protocol-failsoft session does not route
          // through the virtual proxy. Return to the auto anchor first; `tried`
          // (including `missingRef`) keeps the retry on a different candidate.
          if (virtualId && !virtualSessions.has(sessionID) && !isVirtualRef(event.model)) {
            try {
              await ctx.session.switchModel({
                sessionID,
                model: { providerID: VIRTUAL_PROVIDER, id: virtualId },
              });
              virtualSessions.add(sessionID);
              virtualIds.set(sessionID, virtualId);
            } catch (restoreErr) {
              if (opts.verbose) console.log(`[modelselect] auto anchor restore skipped: ${restoreErr?.message ?? restoreErr}`);
            }
          }
          const picked = await resolveSessionPick(sessionID, {
            preference,
            availability: await currentAvailability({ force: true, sessionID }),
          });
          const nextPick = pickFrom(picked, lastMedia.get(sessionID));
          if (refString(nextPick) === missingRef || (triedFor(sessionID) || []).includes(refString(nextPick))) {
            // No other candidate: retrying would hit the same catalog miss.
            await emitFailoverReport(event, sessionID, triedFor(sessionID) || [missingRef], null);
            return;
          }
          setVirtualPick(sessionID, nextPick);
          if (virtualId) await syncVirtualApiFor(nextPick, virtualId, sessionID);
          await emitFailoverReport(event, sessionID, [missingRef], refString(nextPick));
          event.decision = { retry: true, delay: 0 };
          if (opts.verbose) console.log(`[modelselect] catalog miss retry ${missingRef} → ${refString(nextPick)} session=${sessionID}`);
        } catch (missErr) {
          if (opts.verbose) console.log(`[modelselect] catalog-miss retry skipped: ${missErr?.message ?? missErr}`);
        }
        return;
      }
      // Wire-protocol mismatch on a virtual session: the virtual entry's
      // catalog `api` missed the pick's protocol (stale endpoints map,
      // first-turn race, title/warming aux request, or a host that pins
      // the session route before the per-turn re-point), so the driver
      // dispatched on the wrong route and Zen answered
      // ModelProtocolUnsupported — or a bare HTTP 404 when the model is
      // not served on that endpoint at all. Re-sync the `api` to the
      // pick's protocol AND move the session onto the real pick: the
      // virtual chat-default driver cannot speak a responses/messages
      // pick, while the real provider dispatches its own models natively
      // (a direct opencode/muse-spark-1.3-contributor-free turn succeeds
      // where the virtual dispatch 400s). The retried attempt then
      // resolves its route against the real provider. The re-resolve
      // below runs through the route refinement (unroutable endpoints and
      // media-incompatible picks are skipped), so a retry after a 404 on
      // a filtered pick lands on a dispatchable model. This leaves virtual
      // mode for the session (later turns are hands-off), but a working
      // real-model session beats a stuck virtual one. Never latched: a
      // routing miss is not quota exhaustion. One shot per window (see
      // PROTOCOL_RETRY_TTL_MS): a stale arm from a long-ago success
      // expires so the next independent mismatch retries again. The
      // re-sync persists for later turns via virtualApiWanted.
      const sessionVirtualId = event.sessionID
        ? (virtualIds.get(event.sessionID) || (isVirtualRef(event.model) ? event.model.id : null))
        : null;
      // A rosetta session must be on the Responses wire. When the host decodes
      // the proxy's Responses stream with an OpenAI Chat decoder it reports its
      // own "OpenAI Chat stream ended without finish_reason": that is a wire
      // mismatch, not a truncated upstream, and the one-shot api re-sync below
      // is the fix. Classifying it as invalid-output only cascades to the next
      // model on the same wrong wire.
      const rosettaChatMismatch =
        isRosettaVirtualId(sessionVirtualId) &&
        /openai chat stream ended without finish_reason/i.test(String(err?.message ?? err ?? ''));
      if (isProtocolMismatch(err) || rosettaChatMismatch) {
        const sessionID = event.sessionID;
        const isVirtual = Boolean(
          sessionID && (virtualSessions.has(sessionID) || isVirtualRef(event.model)),
        );
        if (!isVirtual || opts.suggestOnly) return;
        const armedAt = protocolRetry.get(sessionID);
        if (armedAt !== undefined) {
          protocolRetry.delete(sessionID);
          // One shot per window: a fresh arm means the retried attempt
          // already had its chance — never loop. A stale arm (a retried
          // turn that succeeded long ago) is forgotten so the next
          // independent mismatch retries again instead of being swallowed.
          if (Date.now() - armedAt <= PROTOCOL_RETRY_TTL_MS) return;
        }
        try {
          const virtualId = virtualIds.get(sessionID) || (isVirtualRef(event.model) ? event.model.id : null);
          const preference = virtualId ? preferenceForVirtualId(virtualId, opts.autoPreference) : opts.autoPreference;
          // Remember the concrete protocol fail-soft target. If that target is
          // absent at runtime, catalog-miss recovery must not pick it again;
          // it should continue down `chainAll`. Pure protocol mismatch keeps
          // its existing one-shot same-model retry behavior.
          const where = sessionTask(sessionID);
          const taskType = where
            ? where.taskType
            : (
                await resolveTask({
                  sessionID,
                  text: prompts.get(sessionID) ?? '',
                  files: promptFiles.get(sessionID) ?? [],
                  agent: undefined,
                  assistantSnippet: '',
                })
              ).taskType;
          const picked = await resolveModel({
            taskType: taskTypeForVirtualId(virtualId, taskType),
            opts: { ...opts, autoPreference: preference },
            cacheDir,
            media:
              lastMedia.get(sessionID) ??
              (where && where.prev && Array.isArray(where.prev.media) ? where.prev.media : []),
            capabilitiesFor: liveCapabilitiesFor,
            catalog,
            registry,
            availability: await currentAvailability({ sessionID }),
            tried: triedFor(sessionID),
            requireRosetta: isRosettaVirtualId(virtualId),
          });
          const ref = splitModelRef(picked.model);
          const pick = {
            providerID: ref.providerID,
            id: ref.id,
            endpoint: picked.endpoint ?? null,
            endpointPath: picked.endpointPath ?? null,
            think: picked.think ?? null,
            media: picked.media ?? lastMedia.get(sessionID) ?? [],
            cost: typeof picked.cost === 'number' ? picked.cost : null,
            chainPos: Number.isFinite(picked.chainPos) ? picked.chainPos : null,
            chainLen: Number.isFinite(picked.chainLen) ? picked.chainLen : null,
          };
          markTried(sessionID, `${pick.providerID}/${pick.id}`);
          setVirtualPick(sessionID, pick);
          if (virtualId) await syncVirtualApiFor(pick, virtualId, sessionID);
          // Rosetta never leaves its virtual anchor: the proxy translates
          // Responses to the upstream protocol, so a mismatch is re-synced
          // and retried through the proxy. No switchModel, no auto-origin
          // landing — the session stays virtual and only switches upstream
          // on failover (with its chat report).
          if (isRosettaVirtualId(virtualId)) {
            const prev = (where && where.prev) || {};
            writeStatus(cacheDir, sessionID ?? 'default', {
              taskType,
              tier: picked.tier,
              model: picked.model,
              anchor: typeof prev.anchor === 'string' ? prev.anchor : null,
              limits: effectiveLimitFor(picked.model),
              decision: typeof prev.decision === 'string' ? prev.decision : null,
              goOk: typeof prev.goOk === 'boolean' ? prev.goOk : (picked.goOk ?? null),
              think: picked.think ?? null,
              variant: null,
              freeExhausted: prev.freeExhausted ?? picked.freeExhausted ?? null,
              goPercent: picked.usage && typeof picked.usage.percent === 'number' ? picked.usage.percent : (typeof prev.goPercent === 'number' ? prev.goPercent : null),
              goLimited: picked.usage && typeof picked.usage.limited === 'boolean' ? picked.usage.limited : (typeof prev.goLimited === 'boolean' ? prev.goLimited : null),
              budgetLimited: picked.usage && typeof picked.usage.budgetLimited === 'boolean' ? picked.usage.budgetLimited : (typeof prev.budgetLimited === 'boolean' ? prev.budgetLimited : null),
              source: `${picked.source}+protocol-rosetta-resync`,
              suggestOnly: opts.suggestOnly,
              media: picked.media ?? prev.media ?? [],
            });
          } else {
          // Fail soft off virtual mode: a re-synced catalog alone cannot
          // save the retry while the session stays pinned to the virtual
          // chat route — persist the real pick (best-effort; a host
          // without switchModel keeps the plain re-synced retry below).
          let landed = false;
          try {
            await ctx.session.switchModel({
              sessionID,
              model: { providerID: pick.providerID, id: pick.id },
            });
            landed = true;
          } catch (switchErr) {
            if (opts.verbose) console.log(`[modelselect] protocol fail-soft switch skipped: ${switchErr?.message ?? switchErr}`);
          }
          if (landed) {
            // Remember the auto anchor and the concrete ref we landed on:
            // a failure here (or the mismatch itself) returns the NEXT user
            // turn to `modelselect/<origin>` instead of stranding the
            // session on a real model.
            persistAutoFailSoft(sessionID, virtualId, pick);
            // The session now dispatches natively: stop stamping virtual
            // routing headers onto its attempts (the retried dispatch must
            // be a pure real-provider turn).
            virtualSessions.delete(sessionID);
            const prev = (where && where.prev) || {};
            writeStatus(cacheDir, sessionID ?? 'default', {
              taskType,
              tier: picked.tier,
              model: picked.model,
              anchor: null,
              limits: effectiveLimitFor(picked.model),
              decision: typeof prev.decision === 'string' ? prev.decision : null,
              goOk: typeof prev.goOk === 'boolean' ? prev.goOk : (picked.goOk ?? null),
              think: picked.think ?? null,
              variant: null,
              freeExhausted: prev.freeExhausted ?? picked.freeExhausted ?? null,
              goPercent: picked.usage && typeof picked.usage.percent === 'number' ? picked.usage.percent : (typeof prev.goPercent === 'number' ? prev.goPercent : null),
              goLimited: picked.usage && typeof picked.usage.limited === 'boolean' ? picked.usage.limited : (typeof prev.goLimited === 'boolean' ? prev.goLimited : null),
              budgetLimited: picked.usage && typeof picked.usage.budgetLimited === 'boolean' ? picked.usage.budgetLimited : (typeof prev.budgetLimited === 'boolean' ? prev.budgetLimited : null),
              source: `${picked.source}+protocol-failsoft`,
              suggestOnly: opts.suggestOnly,
              media: picked.media ?? prev.media ?? [],
            });
          }
          } // end non-rosetta fail-soft (rosetta stays virtual above)
        } catch {
          // re-sync is best-effort; the retry below still gets its chance
        }
        protocolRetry.set(sessionID, Date.now());
        event.decision = { retry: true, delay: 0 };
        if (opts.verbose) console.log(`[modelselect] protocol mismatch re-synced, retrying session=${sessionID}`);
        return;
      }
      const errStatus =
        err?.status ?? err?.error?.status ?? err?.cause?.status ?? err?.response?.status ?? null;
      const ref = refForFailure(event.sessionID, event.model, virtualSessions, lastVirtualPick);
      const freeSide = isFreeModelRef(ref, readModelTable(cacheDir));
      // Same synthetic-envelope rule as http.response: a host-built error
      // from our 503 carries either the stamped kind or at least our own
      // wording, which must never re-derive a quota latch. Unknown stamp
      // degrades to transport (no latch; latchCauseFor below still names
      // the proxy's fresh latch as the cause).
      const syntheticErr = syntheticProxyInfoFromError(err);
      const decision = syntheticErr
        ? {
            kind: stampedKindFor(syntheticErr.kind === 'unknown' ? 'transport' : syntheticErr.kind, freeSide, syntheticErr.perModel),
            latch: null,
            retry: true,
            refusalSource: syntheticErr.refusalSource ?? null,
          }
        : decideFailover({ status: errStatus, bodyText: '', error: err, isFree: freeSide, allowRetry: true, serverVersion });
      const cause = decision.kind === 'rate-limit' ? 'rate-limited'
        : decision.kind === 'free-exhausted' ? 'exhausted'
        : decision.kind === 'paid-limit' ? 'paid-limit'
        : decision.kind === 'auth' ? 'auth'
        : decision.kind === 'refusal' ? 'refusal'
        : decision.kind === 'invalid-request' ? 'invalid-request'
        : decision.kind === 'invalid-output' ? (latchCauseFor(ref) ?? 'invalid-output')
        : decision.kind === 'unknown' ? (latchCauseFor(ref) ?? (errStatus ? `unknown (http ${errStatus})` : 'unknown'))
        : latchCauseFor(ref) ?? `error:${err?.type ?? decision.kind ?? 'error'}`;
      const retryMessage = err?.message ? String(err.message) : String(err?.type ?? '');
      const upstreamNote = syntheticErr && syntheticErr.upstreamStatus
        ? ` · upstream HTTP ${syntheticErr.upstreamStatus}${syntheticErr.upstreamCode ? ` (${syntheticErr.upstreamCode})` : ''}`
        : '';
      recordExclusion(cacheDir, {
        ref: refString(ref),
        kind: decision.kind,
        status: errStatus,
        source: 'retry',
        message: retryMessage + upstreamNote,
        until: decision.latch ? Date.now() + decision.latch.ttlMs : 0,
      });
      if (ref) armFailover(event.sessionID, ref, cause, decision.refusalSource);
      const forceRetryFromArm = async () => {
        const armedAny = failoverArmed.get(event.sessionID);
        if (armedAny === undefined) return;
        failoverArmed.delete(event.sessionID);
        if (armIsStale(armedAny)) return;
        await forceFailoverRetry(event, armedAny);
      };
      if (decision.latch && freeSide && (decision.kind === 'rate-limit' || decision.kind === 'free-exhausted')) {
        await noteFreeExhaustion(
          event.sessionID,
          ref,
          `retry ${err?.type ?? 'error'}`,
          decision.kind === 'rate-limit' ? 'rate-limit' : 'exhaustion',
        );
      } else if (decision.latch) {
        const failedRef = refString(ref);
        if (failedRef && failedRef !== '/') {
          markFreeQuota(cacheDir, {
            model: failedRef,
            detail: `retry ${err?.type ?? 'error'}`,
            kind: decision.latch.kind || 'paid-limit',
          });
          await currentAvailability({ force: true });
          await syncRoutingNow();
        }
      }
      await forceRetryFromArm();
    } catch {
      // never break the session
    }
  });

  // Session lifecycle eviction: hosts that surface deleted/error session
  // events let us drop every session-keyed entry instead of leaking it
  // for the instance's life. Registration is defensive (unknown hook
  // names are caught) and the returned disposables join cleanup below.
  for (const lifecycleName of ['deleted', 'session.deleted', 'error', 'session.error']) {
    try {
      await registerSessionHook(lifecycleName, async (event) => {
        const sid =
          event?.sessionID ?? event?.sessionId ?? event?.id ??
          event?.session?.id ?? event?.session?.sessionID ?? null;
        if (sid) evictSession(sid);
      });
    } catch {
      // host has no such hook surface: eviction stays cleanup-driven
    }
  }

  // Panel arm/disarm requests arrive through `wait-requests.json`, which this
  // process only reads; a slow poll keeps the button responsive without any
  // host event surface. Unref'd so it never holds the process open.
  waitRequestTimer = setInterval(() => {
    void applyWaitRequests().catch(() => {});
  }, WAIT_REQUEST_POLL_MS);
  if (typeof waitRequestTimer.unref === 'function') waitRequestTimer.unref();
  void applyWaitRequests().catch(() => {});

  // Unload cleanup: mark disposed first (woken waiters/hooks re-check it
  // after awaits), release the dispatch mutex, dispose every session-hook
  // and transform registration, restore the patched `switchModel`, clear
  // all session state, and stop the proxy. The port is exposed for the
  // sim harness so it can exercise the real stateless route through the
  // real HTTP proxy.
  const cleanup = async () => {
    disposed = true;
    if (waitRequestTimer) {
      clearInterval(waitRequestTimer);
      waitRequestTimer = null;
    }
    releaseAllVirtualDispatch();
    for (const reg of [...sessionHookRegistrations].reverse()) {
      await disposeRegistration(reg);
    }
    sessionHookRegistrations.length = 0;
    if (syncTransformRegistration) {
      await disposeRegistration(syncTransformRegistration);
      syncTransformRegistration = null;
    }
    for (const reg of [...registrations].reverse()) {
      await disposeRegistration(reg);
    }
    registrations.length = 0;
    if (originalSwitchModel && patchedSwitchModel && ctx.session && ctx.session.switchModel === patchedSwitchModel) {
      try {
        ctx.session.switchModel = originalSwitchModel;
      } catch {
        // frozen host object: nothing more to restore
      }
    }
    clearAllSessionState();
    heldVirtualDispatch.clear();
    if (proxy) {
      try {
        await proxy.close();
      } catch {
        // ignore
      }
      proxy = null;
    }
  };
  cleanup.proxyPort = proxy ? proxy.port : null;
  return cleanup;
}

module.exports = {
  id: ID,
  setup,
  virtualLimitFor,
  compatibilityFor,
  syntheticProxyInfo,
  syntheticProxyInfoFromBody,
  syntheticProxyInfoFromError,
  stampedKindFor,
  FREE_RETRY_TTL_MS,
  MAX_FAILOVER_ATTEMPTS,
  PROTOCOL_RETRY_TTL_MS,
  VIRTUAL_DISPATCH_TTL_MS,
  VIRTUAL_DISPATCH_POLL_MS,
  VIRTUAL_PROVIDER,
  VIRTUAL_FREE,
  VIRTUAL_GO,
  VIRTUAL_SMALL,
  VIRTUAL_ROSETTA,
  VIRTUAL_TTS,
  VIRTUAL_SPEECH,
  VIRTUAL_EMBEDDING,
  VIRTUAL_MUSIC,
  VIRTUAL_DECISION,
  VIRTUAL_ROUTER,
  VIRTUAL_TOOL_CALL,
  VIRTUAL_IMAGE,
  VIRTUAL_VIDEO,
  VIRTUAL_TRANSCRIPTION,
  VIRTUAL_MODELS,
  VIRTUAL_REF,
  isVirtualRef,
  preferenceForVirtualId,
  taskTypeForVirtualId,
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  isCustomEndpointPath,
};
module.exports.default = module.exports;
