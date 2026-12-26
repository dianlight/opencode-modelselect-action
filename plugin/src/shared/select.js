'use strict';

/**
 * Shared model selection: loads the central model config with a
 * time-based cache (`configRefreshMinutes`, 0 = always refetch,
 * default 1440 = 24h) and resolves go/free/auto tiers.
 *
 * Tier probing mirrors github-action/src/index.js (Go usage endpoint + free probe);
 * kept best-effort here so a live-quota failure degrades to the
 * preferred tier instead of failing the session.
 */

const fs = require('node:fs');
const path = require('node:path');
const { TASK_TYPES, normalizeAgentMap } = require('./detect');
const { DEFAULT_TASK_TYPES_URL } = require('./tasktypes');
const { resolveToken } = require('./auth');
const { isFreeQuotaFresh } = require('./freequota');
const { parseGoUsageWindows, goWindowsExhausted } = require('./core/probe');
const {
  readUsageLimits,
  normalizeZenPayload,
  writeUsageLimits,
  goVetoFromSnapshot,
  clearUsageVeto,
  SNAPSHOT_SKIP_MS,
} = require('./usage');
const { isFreeModelString, firstPaidModel, splitModelRefStrict } = require('./core/model-ref');
const { selectWithinBudget } = require('./core/budget');
const { entryFor, normalizeThink } = require('./core/lookup');
const { buildChain, rankedModels, exclusionReason, refKey, normalizeRef, modelPresent } = require('./core/chain');
const { indexCatalog, rowsForModel } = require('./core/catalog');
const { buildV2Chain, taskEntryV2, excludedVariants } = require('./core/registry');

const rosetta = require('./rosetta-translate');

const DEFAULT_CONFIG_URL =
  'https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-config.json';
// No separate v2 task file is published: the v2 view is derived from the
// v1 config's `ranked` lists (core/registry.js). The URL stays as an
// explicit-override option for forks that still publish the legacy file.
const DEFAULT_CONFIG_V2_URL = '';
// The registry is the sole published inventory; core/catalog.js flattens
// its variants into catalog rows for the v1 chain.
const DEFAULT_CATALOG_URL = 'https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-registry-v2.json';
const DEFAULT_REGISTRY_URL = 'https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-registry-v2.json';
const DEFAULT_CATALOG_REFRESH_MINUTES = 1440;
const DEFAULT_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const FETCH_TIMEOUT_MS = 10000;

function normalizeOptions(raw = {}, env = process.env) {
  const tier = String(raw.tier ?? 'auto').toLowerCase();
  if (!['go', 'free', 'auto'].includes(tier)) throw new Error(`Invalid tier '${raw.tier}'.`);
  const announce = String(raw.announce ?? 'switch').toLowerCase();
  if (!['switch', 'always', 'off'].includes(announce)) throw new Error(`Invalid announce '${raw.announce}'.`);
  const preference = String(raw.autoPreference ?? raw['auto-preference'] ?? 'free-first').toLowerCase();
  // Host detection force: 'auto' (default, detect) | 'on' (always
  // OpenChamber) | 'off' (always standalone). The `MODELSELECT_OPENCHAMBER`
  // env is read later by shared/host.js resolveHost — kept out of the
  // option so option/env/map precedence stays in one place.
  const openchamber = String(raw.openchamber ?? raw['open-chamber'] ?? 'auto').toLowerCase().trim();
  if (!['auto', 'on', 'off'].includes(openchamber)) {
    throw new Error(`Invalid openchamber '${raw.openchamber ?? raw['open-chamber']}'.`);
  }
  // Option > OPENCODE_API_KEY > the opencode / opencode-go key in OpenCode's
  // auth store (see auth.js: GUI hosts like OpenChamber start their own
  // OpenCode server without the shell env, but /connect already wrote the key
  // to auth.json). `tokenSource` is for verbose diagnostics only — never log
  // the token itself.
  const { token, source: tokenSource } = resolveToken(raw, env);
  let refresh = raw.configRefreshMinutes ?? raw.refreshMinutes ?? 1440;
  refresh = Number(refresh);
  if (!Number.isFinite(refresh) || refresh < 0) throw new Error('configRefreshMinutes must be >= 0.');
  let defaultTaskType = String(raw.defaultTaskType ?? raw['default-task-type'] ?? 'generic').toLowerCase();
  if (defaultTaskType === 'auto') defaultTaskType = 'generic';
  if (!TASK_TYPES.includes(defaultTaskType)) {
    throw new Error(`Unknown defaultTaskType '${raw.defaultTaskType ?? raw['default-task-type']}'.`);
  }
  // Budget cap: blended $/1M (same as the action's max-cost input).
  // Empty/absent = disabled (null); anything set must be a non-negative number.
  let maxCost = raw.maxCost ?? raw['max-cost'] ?? '';
  maxCost = String(maxCost).trim() === '' ? null : Number(maxCost);
  if (maxCost !== null && (!Number.isFinite(maxCost) || maxCost < 0)) {
    throw new Error(`maxCost must be a non-negative number (blended $/1M), got '${raw.maxCost ?? raw['max-cost']}'.`);
  }
  // Provider allowlist (same semantics as the action's `available-providers`
  // input): the slugs of providers the caller can actually reach. Empty →
  // any provider the catalog knows about, so external providers configured
  // in the OpenCode console (e.g. FreeModel, OpenRouter) are included.
  // Key-agnostic: slugs are the catalog provider ids (opencode /
  // opencode-go / console vendor slugs).
  const availableProvidersRaw = raw.availableProviders ?? raw['available-providers'];
  const availableProviders = Array.isArray(availableProvidersRaw)
    ? availableProvidersRaw.map((p) => String(p ?? '').trim().toLowerCase()).filter(Boolean)
    : String(availableProvidersRaw ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
  return {
    taskType: String(raw.taskType ?? raw['task-type'] ?? 'auto'),
    defaultTaskType,
    agentTaskMap: normalizeAgentMap(
      raw.agentTaskMap ?? raw['agent-task-map'] ?? raw.agentMap ?? raw['agent-map'] ?? {},
    ),
    tier,
    autoPreference: preference === 'go-first' ? 'go-first' : 'free-first',
    configUrl: String(raw.configUrl ?? raw['config-url'] ?? DEFAULT_CONFIG_URL),
    configV2Url: String(raw.configV2Url ?? raw['config-v2-url'] ?? DEFAULT_CONFIG_V2_URL),
    configRefreshMinutes: refresh,
    taskTypesUrl: String(
      raw.taskTypesUrl ?? raw['task-types-url'] ?? raw.tasktypesUrl ?? DEFAULT_TASK_TYPES_URL,
    ),
    fallbackModel: String(raw.fallbackModel ?? raw['fallback-model'] ?? '').trim(),
    decisionModel: String(raw.decisionModel ?? raw['decision-model'] ?? raw.decisionModelOverride ?? '').trim(),
    maxCost,
    openchamber,
    catalogUrl: String(raw.catalogUrl ?? raw['catalog-url'] ?? DEFAULT_CATALOG_URL),
    registryUrl: String(raw.registryUrl ?? raw['registry-url'] ?? DEFAULT_REGISTRY_URL),
    catalogRefreshMinutes: (() => {
      const r = raw.catalogRefreshMinutes ?? raw['catalog-refresh-minutes'] ?? DEFAULT_CATALOG_REFRESH_MINUTES;
      const n = Number(r);
      return Number.isFinite(n) && n >= 0 ? n : DEFAULT_CATALOG_REFRESH_MINUTES;
    })(),
    availableProviders,
    token,
    tokenSource,
    usageUrl: String(raw.usageUrl ?? raw['usage-url'] ?? DEFAULT_USAGE_URL),
    verbose: Boolean(raw.verbose ?? false),
    suggestOnly: Boolean(raw.suggestOnly ?? raw['suggest-only'] ?? raw.suggest_only ?? false),
    announce,
    ...require('./decision-refine').normalizeDecisionRefineOptions(raw),
    ...require('./decision-hint').normalizeDecisionHintOptions(raw),
    ...require('./continuation').normalizeHistoryOptions(raw),
  };
}

/** Terse chat-visible pick line. suggestOnly turns `→` into `would use`. */
function formatResetIn(ms) {
  const s = Math.max(0, Math.ceil(Number(ms) / 1000));
  if (!Number.isFinite(s)) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return h + 'h ' + m + 'm';
  if (m > 0) return m + 'm ' + (s % 60) + 's';
  return s + 's';
}

/** Utilization suffix for the announce/suggest-only lines (`go 92%`,
 * plus `limited` / `budget-limited` and the reset countdown when known).
 * Empty when the snapshot carries no usable percent. Never throws. */
function usageNote(usage) {
  try {
    if (!usage || typeof usage.percent !== 'number' || !Number.isFinite(usage.percent)) return '';
    let s = `go ${Math.round(usage.percent)}%`;
    if (usage.limited) s += ' limited';
    else if (usage.budgetLimited) s += ' budget-limited';
    if (typeof usage.resetsAt === 'number' && usage.resetsAt > 0) {
      const left = formatResetIn(usage.resetsAt - Date.now());
      if (left) s += `, resets in ${left}`;
    }
    return s;
  } catch {
    return '';
  }
}

function formatAnnounce({ taskType, tier, model, suggestOnly, decision, usage, cost, chainPos, chainLen }) {
  const verb = suggestOnly ? 'would use' : '→';
  const tail = decision ? ` decision=${decision}` : '';
  const note = usageNote(usage);
  let extra = '';
  try {
    if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) extra += ` $${cost}/1M`;
  } catch { /* omit price */ }
  try {
    if (Number.isFinite(chainPos) && Number.isFinite(chainLen) && chainPos > 0 && chainLen > 0) {
      extra += ` #${chainPos}/${chainLen}`;
    }
  } catch { /* omit chain position */ }
  return `[modelselect: task=${taskType} tier=${tier} ${verb} ${model}${extra}${tail}${note ? ` (${note})` : ''}]`;
}

/**
 * Chat-visible explanation for a pick that found no usable model. One line
 * per checked candidate with the gate that excluded it, plus the model that
 * will be used instead. No candidate is truncated. Emitted even when
 * `announce=off`: it is a failure report, not a routing announcement.
 */
function exclusionParts(excluded, limit = Infinity) {
  const list = Array.isArray(excluded) ? excluded.filter((e) => e && e.ref) : [];
  if (list.length === 0) return null;
  const shown = list.slice(0, Math.max(1, limit));
  const parts = shown.map((e) => `${e.ref} (${e.reason || 'unavailable'})`);
  const extra = list.length - shown.length;
  if (extra > 0) parts.push(`+${extra} more`);
  return { count: list.length, text: parts.join(', ') };
}

function formatFallbackSummary(excluded, fallbackModel, limit = Infinity) {
  const parts = exclusionParts(excluded, limit);
  if (!parts) return '';
  // Never claim "using X" for an X that is itself in the excluded list:
  // the printed reason already says why it cannot serve, so echoing it as
  // the fallback reads as a contradiction (and the dispatch that follows
  // is guaranteed to fail). The caller still dispatches the configured
  // fallback — an explicit user pin outranks the report — but the summary
  // omits the tail instead of blessing a known-dead ref.
  const excludedRefs = new Set(
    (Array.isArray(excluded) ? excluded : []).map((e) => (e && e.ref ? refKey(e.ref) : '')).filter(Boolean),
  );
  const tail = fallbackModel && !excludedRefs.has(refKey(fallbackModel)) ? `; using ${fallbackModel}` : '';
  return `[modelselect] no usable model — checked ${parts.count}: ${parts.text}${tail}`;
}

/**
 * Chat-sized view of selection-time gates: distinct reasons keep every ref,
 * a repeated reason keeps `limit` examples plus `+K more (same reason)`.
 * `limit = Infinity` is the opt-in full-detail path (status/doctor).
 */
function groupedExclusionParts(excluded, limit = 2) {
  const list = Array.isArray(excluded) ? excluded.filter((e) => e && e.ref) : [];
  if (list.length === 0) return null;
  const byReason = new Map();
  for (const item of list) {
    const reason = item.reason || 'unavailable';
    if (!byReason.has(reason)) byReason.set(reason, []);
    byReason.get(reason).push(item);
  }
  const cap = Number.isFinite(limit) ? Math.max(1, limit) : Infinity;
  const parts = [];
  for (const [reason, group] of byReason) {
    const shown = group.slice(0, cap);
    for (const item of shown) parts.push(`${item.ref} (${reason})`);
    const extra = group.length - shown.length;
    if (extra > 0) parts.push(`+${extra} more (same reason)`);
  }
  return { count: list.length, text: parts.join(', ') };
}

function candidateParts(refs, limit = 2) {
  const list = (Array.isArray(refs) ? refs : [])
    .map((r) => (r && typeof r === 'object' ? r.ref : r))
    .filter(Boolean);
  if (list.length === 0) return null;
  const cap = Number.isFinite(limit) ? Math.max(1, limit) : Infinity;
  const shown = list.slice(0, cap);
  const extra = list.length - shown.length;
  if (extra > 0) shown.push(`+${extra} more`);
  return { count: list.length, text: shown.join(', ') };
}

/**
 * Chat-visible failover report: refs actually blocked this session (with
 * their classified cause), selection-time gate exclusions (capped when a
 * reason repeats), and usable chain candidates that were not tried — each
 * in its own labelled group. Legacy array input is treated as tried refs.
 * Full detail for status/doctor callers: pass `limit = Infinity` or
 * `meta.fullDetail`. Dedupe stays in the caller, via `reportSignature`.
 */
function formatFailoverSummary(report, nextModel, limit = 2, meta = {}) {
  const data = Array.isArray(report) ? { items: report } : (report && typeof report === 'object' ? report : {});
  const seen = new Set();
  const unique = (list) => (Array.isArray(list) ? list : []).filter((e) => {
    if (!e || !e.ref || seen.has(e.ref)) return false;
    seen.add(e.ref);
    return true;
  });
  const tried = exclusionParts(unique(data.items), Infinity);
  const gates = groupedExclusionParts(unique(data.excluded), limit);
  if (!tried && !gates) return '';
  const count = (tried?.count ?? 0) + (gates?.count ?? 0);
  const text = [tried && tried.text, gates && gates.text].filter(Boolean).join(', ');
  let line = `[modelselect] chain failover — excluded ${count}: ${text}`;
  // Never claim `using X` when X is itself in the excluded set. That is the
  // resolver handing back a ref the same gate (e.g. runtime inventory) just
  // rejected — which then catalog-misses and re-arms failover. Treat it as
  // no usable next candidate instead of printing a self-contradiction.
  const normalizedNext = nextModel ? normalizeRef(nextModel) : null;
  const nextExcluded = Boolean(
    normalizedNext &&
      [...(data.items || []), ...(data.excluded || [])].some((e) => e && normalizeRef(e.ref) === normalizedNext),
  );
  if (nextModel && !nextExcluded) line += `; using ${nextModel}`;
  else if (nextModel && nextExcluded) line += '; no usable candidate left';
  else if (meta.degraded) {
    const rem = Number.isFinite(meta.remaining) ? String(meta.remaining) : 'unknown';
    line += `; degraded exhaustion (attempted ${meta.attempted ?? count}, remaining ${rem})`;
  } else line += '; no candidate left';
  const notTried = candidateParts(data.notTried, limit);
  if (notTried) line += `; not tried ${notTried.count}: ${notTried.text}`;
  return line;
}

/**
 * Switch-mode dedup: emit on the first turn (no applied/announced key yet)
 * and whenever the pick differs from both the applied pick (sticky/applied,
 * which never moves in suggestOnly) and the last announced pick.
 */
function shouldAnnounce(mode, key, appliedKey, announcedKey) {
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  return key !== appliedKey && key !== announcedKey;
}

function cacheFile(cacheDir, basename = 'model-config-cache.json') {
  return path.join(String(cacheDir), basename);
}

function readCache(cacheDir, basename = 'model-config-cache.json') {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(cacheDir, basename), 'utf8'));
    if (raw && typeof raw === 'object' && raw.config && typeof raw.fetchedAt === 'number') return raw;
  } catch {
    // no usable cache
  }
  return null;
}

function writeCache(cacheDir, config, basename = 'model-config-cache.json') {
  fs.mkdirSync(String(cacheDir), { recursive: true });
  fs.writeFileSync(cacheFile(cacheDir, basename), JSON.stringify({ fetchedAt: Date.now(), config }), 'utf8');
}

/**
 * ONE freshness rule for every cache reader (config, catalog, registry):
 * the timestamp must be in the past (`0 <= age`, so a future/clock-skewed
 * `fetchedAt` is never trusted) and the age strictly below the window.
 * `windowMs <= 0` means ALWAYS refetch: `configRefreshMinutes: 0` /
 * `catalogRefreshMinutes: 0` never turn into "reuse forever".
 */
function isCacheFresh(fetchedAt, windowMs, now = Date.now()) {
  const at = Number(fetchedAt);
  const window = Number(windowMs);
  if (!Number.isFinite(at) || !Number.isFinite(window) || window <= 0) return false;
  const age = Number(now) - at;
  return age >= 0 && age < window;
}

function isFresh(cached, refreshMinutes) {
  if (!cached) return false;
  return isCacheFresh(cached.fetchedAt, Number(refreshMinutes) * 60 * 1000);
}

const CATALOG_CACHE_BASENAME = 'provider-catalog-cache.json';

function readCatalogCache(cacheDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(cacheDir, CATALOG_CACHE_BASENAME), 'utf8'));
    if (raw && typeof raw === 'object' && typeof raw.fetchedAt === 'number') return raw;
  } catch {
    // no usable catalog cache
  }
  return null;
}

function writeCatalogCache(cacheDir, catalog) {
  fs.mkdirSync(String(cacheDir), { recursive: true });
  fs.writeFileSync(cacheFile(cacheDir, CATALOG_CACHE_BASENAME), JSON.stringify({ fetchedAt: Date.now(), catalog }), 'utf8');
}

/** Key-agnostic provider inventory (the registry file; variants flattened by core/catalog.js), cached like the config. Never throws. */
async function loadCatalogFor(opts, cacheDir) {
  const url = String(opts?.catalogUrl ?? DEFAULT_CATALOG_URL);
  const refresh = Number(opts?.catalogRefreshMinutes ?? DEFAULT_CATALOG_REFRESH_MINUTES);
  const cached = readCatalogCache(cacheDir);
  if (cached && isCacheFresh(cached.fetchedAt, refresh * 60 * 1000)) {
    return cached.catalog ?? null;
  }
  let data = null;
  try {
    data = await fetchRemote(url);
  } catch {
    data = null;
  }
  if (data) {
    try {
      writeCatalogCache(cacheDir, data);
    } catch {
      // best-effort: next run refetches
    }
    return data;
  }
  return cached ? cached.catalog ?? null : null;
}

const REGISTRY_CACHE_BASENAME = 'model-registry-v2-cache.json';

function readRegistryCache(cacheDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(cacheDir, REGISTRY_CACHE_BASENAME), 'utf8'));
    if (raw && typeof raw === 'object' && typeof raw.fetchedAt === 'number' && raw.registry) return raw;
  } catch {
    // no usable registry cache
  }
  return null;
}

function writeRegistryCache(cacheDir, registry) {
  fs.mkdirSync(String(cacheDir), { recursive: true });
  fs.writeFileSync(cacheFile(cacheDir, REGISTRY_CACHE_BASENAME), JSON.stringify({ fetchedAt: Date.now(), registry }), 'utf8');
}

/**
 * Provider-model v2 registry (`data/model-registry-v2.json`), cached like the
 * config with the catalog refresh window. Never throws; null degrades to the
 * v1 task entries.
 */
async function loadRegistryFor(opts, cacheDir) {
  const url = String(opts?.registryUrl ?? DEFAULT_REGISTRY_URL);
  const refresh = Number(opts?.catalogRefreshMinutes ?? DEFAULT_CATALOG_REFRESH_MINUTES);
  const cached = readRegistryCache(cacheDir);
  if (cached && isCacheFresh(cached.fetchedAt, refresh * 60 * 1000)) {
    return cached.registry ?? null;
  }
  let data = null;
  try {
    data = await fetchRemote(url);
  } catch {
    data = null;
  }
  if (data) {
    try {
      writeRegistryCache(cacheDir, data);
    } catch {
      // best-effort: next run refetches
    }
    return data;
  }
  return cached ? cached.registry ?? null : null;
}

async function fetchRemote(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'opencode-modelselect-plugin/0.1' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Load config honoring configRefreshMinutes; stale cache survives fetch failures. */
async function loadConfig(opts, cacheDir) {
  const cached = readCache(cacheDir);
  if (isFresh(cached, opts.configRefreshMinutes)) return { config: cached.config, source: 'cache', stale: false };
  let remote = null;
  let error = null;
  try {
    remote = await fetchRemote(opts.configUrl);
  } catch (err) {
    error = err;
  }
  if (remote) {
    // A failed cache write (permissions, disk full) must not lose a good
    // remote config: the fetch already succeeded, serve it anyway.
    try {
      writeCache(cacheDir, remote);
    } catch {
      // best-effort: next run refetches
    }
    return { config: remote, source: 'remote', stale: false };
  }
  if (cached) return { config: cached.config, source: 'cache-stale', stale: true, error };
  throw new Error(`Model config unreachable (${opts.configUrl}): ${error?.message ?? 'no cache'}`);
}

const CONFIG_V2_CACHE_BASENAME = 'model-config-v2-cache.json';

/**
 * Explicit legacy v2 task table (only when a URL is configured), cached
 * beside the v1 config with the same refresh window. Never throws; with
 * no URL configured the v2 view is derived from the v1 config instead.
 */
async function loadConfigV2(opts, cacheDir) {
  const url = String(opts?.configV2Url ?? DEFAULT_CONFIG_V2_URL).trim();
  const refresh = Number(opts?.configRefreshMinutes ?? 1440);
  const cached = readCache(cacheDir, CONFIG_V2_CACHE_BASENAME);
  // No explicit v2 URL configured: the v2 view is derived from the v1
  // config at resolve time (core/registry.js taskTableV2), so there is
  // nothing to fetch. A still-fresh legacy cache wins (it was generated
  // from the same ranked lists); an expired one yields to derivation.
  if (!url) {
    if (cached && isCacheFresh(cached.fetchedAt, refresh * 60 * 1000)) {
      return { config: cached.config, source: 'cache', stale: false };
    }
    return { config: null, source: 'derived', stale: false };
  }
  if (cached && isCacheFresh(cached.fetchedAt, refresh * 60 * 1000)) {
    return { config: cached.config, source: 'cache', stale: false };
  }
  let remote = null;
  let error = null;
  try {
    remote = await fetchRemote(url);
  } catch (err) {
    error = err;
  }
  if (remote) {
    try {
      writeCache(cacheDir, remote, CONFIG_V2_CACHE_BASENAME);
    } catch {
      // best-effort: next run refetches
    }
    return { config: remote, source: 'remote', stale: false };
  }
  if (cached) return { config: cached.config, source: 'cache-stale', stale: true, error };
  throw new Error(`Model v2 config unreachable (${url}): ${error?.message ?? 'no cache'}`);
}

const GO_QUOTA_TTL_MS = 5 * 60 * 1000;
// Proposal 3: a far-future `resetsAt` must never pin the negative cache
// for the whole window — clamp the hold to 30 minutes (the monthly reset
// can be ~30d out). Unknown/short resets keep the fixed 5 minutes.
const GO_QUOTA_MAX_HOLD_MS = 30 * 60 * 1000;
const goQuotaCache = new Map(); // token -> { ok, at, validUntil }
let noTokenHinted = false; // verbose no-token hint, once per process

/** Epoch-ms reset of the monthly Go window, or null. Never throws. */
function monthlyResetAt(data, now) {
  try {
    const at = now === undefined ? Date.now() : now;
    const windows = parseGoUsageWindows(data);
    const m = Array.isArray(windows) ? windows.find((w) => w && w.name === 'monthly') : null;
    if (m && typeof m.resetSec === 'number' && Number.isFinite(m.resetSec)) return at + m.resetSec * 1000;
    const root = data && data.usage && typeof data.usage === 'object' ? data.usage : data;
    const w = root && (root.monthly || root.monthlyUsage);
    const raw = w && (w.resetsAt ?? w.resetAt ?? w.reset_at ?? w.resets_at);
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function quotaValidUntil({ ok, at, resetsAt }) {
  if (ok !== false || typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) return at + GO_QUOTA_TTL_MS;
  if (resetsAt <= at) return at + GO_QUOTA_TTL_MS;
  return Math.min(resetsAt, at + GO_QUOTA_MAX_HOLD_MS);
}

async function checkGoQuotaLive(token, usageUrl, fetchFn, now) {
  if (!token) return { ok: null, resetsAt: null }; // unknown without a token: let preference decide
  const at = now === undefined ? Date.now() : now;
  const impl = fetchFn || globalThis.fetch;
  if (typeof impl !== 'function') return { ok: null, resetsAt: null };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await impl(usageUrl, {
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403 || res.status === 404) return { ok: false, resetsAt: null };
      if (!res.ok) return { ok: null, resetsAt: null };
      const data = await res.json().catch(() => null);
      const resetsAt = monthlyResetAt(data, at);
      // Every Go window gates the plan, not just the monthly one: the shared
      // core parser normalizes rolling/weekly/monthly and `goWindowsExhausted`
      // is the single rule for "is any of them spent" (percent >= 100 or a
      // blocked status), the same rule the action and the usage snapshot use.
      const windows = parseGoUsageWindows(data);
      if (windows && goWindowsExhausted(windows)) return { ok: false, resetsAt, data };
      return { ok: true, resetsAt, data };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: null, resetsAt: null };
  }
}

/**
 * Cached wrapper: one quota probe per token per window (resetsAt-aware —
 * a far-future reset holds the negative answer up to 30 minutes instead
 * of re-probing every 5). Proposal 5: when `cacheDir` carries a fresh
 * (<90s) usage snapshot it answers without a fetch, and every live Zen
 * answer upserts the display snapshot (merging: Zen carries no budgets,
 * so prior budgets survive). Never throws without a token-shaped answer.
 */
async function checkGoQuota(token, usageUrl, cacheDir, opts = {}) {
  if (!token) return null; // unknown without a token: let preference decide
  const at = opts.now === undefined ? Date.now() : opts.now;
  const cached = goQuotaCache.get(token);
  if (cached && at < cached.validUntil) return cached.ok;
  if (cacheDir) {
    try {
      const snap = readUsageLimits(cacheDir);
      const snapAge = snap && typeof snap.fetchedAt === 'number' ? at - snap.fetchedAt : NaN;
      // 0 <= age: a future fetchedAt (clock skew) is not answered from.
      if (snapAge >= 0 && snapAge < SNAPSHOT_SKIP_MS) {
        // Fresh file answers without a fetch — but never enters the probe
        // cache: a refreshed file must be able to clear a veto (e.g. the
        // hysteresis re-admit) without waiting out a negative hold.
        const verdict = goVetoFromSnapshot(snap, { token, now: at });
        if (verdict && verdict.veto) return false;
        if (verdict && verdict.percent !== null) return true;
      }
    } catch {
      // unreadable snapshot: fall through to the live probe
    }
  }
  const live = await checkGoQuotaLive(token, usageUrl, opts.fetchFn, at);
  goQuotaCache.set(token, { ok: live.ok, at, validUntil: quotaValidUntil({ ok: live.ok, at, resetsAt: live.resetsAt }) });
  if (cacheDir && live.data) {
    // Upsert the display snapshot from the live Zen answer (proposal 5):
    // never throws, never blocks the turn on failure.
    try {
      const fresh = normalizeZenPayload(live.data, at);
      if (fresh) {
        try {
          const prev = readUsageLimits(cacheDir);
          if (prev && Array.isArray(prev.budgets) && prev.budgets.length && !fresh.budgets.length) {
            fresh.budgets = prev.budgets;
          }
        } catch {
          // no prior budgets to preserve
        }
        writeUsageLimits(cacheDir, fresh);
      }
    } catch {
      // best-effort only
    }
  }
  return live.ok;
}

function clearQuotaCache() {
  goQuotaCache.clear();
  clearUsageVeto(); // hysteresis is probe state too: a fresh test run starts unvetoed
  noTokenHinted = false;
}

/**
 * Wire-protocol token ('responses' | 'messages' | 'chat' | 'systemone') for
 * a model from the config's top-level `endpoints` map ({bareId: token}).
 * Returns null when the config carries no entry — the provider default
 * protocol (chat) then applies, matching pre-endpoint behavior.
 *
 * FALLBACK_ENDPOINTS covers the same non-chat rows when the loaded config
 * predates the `endpoints` map (a 24h-cached config written before the
 * upgrade) or is unreachable offline: without it a stale cache resolves a
 * responses-only pick with no token, the virtual `api` stays on chat, and
 * Zen rejects the dispatch with ModelProtocolUnsupported. `chat` needs no
 * fallback row — it IS the provider default. Keep in sync with the
 * maintenance script's endpoint table (`FALLBACK_ENDPOINTS` +
 * `ROUTABLE_TOKENS` in scripts/opencode_maintenance.py, which excludes
 * unroutable models from the rankings).
 */
const FALLBACK_ENDPOINTS = {
  'muse-spark-1.3-contributor-free': 'responses',
  'muse-spark-1.2-contributor-free': 'responses',
  'muse-spark-1.3-contributor': 'responses',
  'muse-spark-1.2-contributor': 'responses',
  'gpt-5.6-luna': 'responses',
  'gpt-6-luna': 'responses',
  'grok-4.5': 'responses',
  'grok-4.6': 'responses',
  'grok-4.7': 'responses',
  'qwen3.5-plus': 'messages',
  'qwen3.6-plus': 'messages',
  'qwen3.7-plus': 'messages',
  'qwen3.7-max': 'messages',
  'qwen3.8-flash': 'messages',
  'jev-1.13-free': 'systemone',
  // Google-native models dispatch as chat through the proxy (the Console
  // translates); the native Google route 404s from OpenCode. Mirrors the
  // maintenance GOOGLE_CHAT_BASE_PATH remap — keep in sync.
  'gemini-4-argon-contributor': 'chat',
  'gemini-4-argon': 'chat',
  'gemini-3-flash': 'chat',
  'gemini-3.1-pro': 'chat',
  'gemini-3.5-flash': 'chat',
  'gemini-3.5-flash-lite': 'chat',
  'gemini-3.6-flash': 'chat',
  'gemini-3.7-flash': 'chat',
  'gemini-3.8-flash': 'chat',
};
function endpointFor(config, model) {
  if (!model) return null;
  const ref = String(model).trim();
  const id = ref.split('/').pop();
  const map = config && config.endpoints;
  if (map && typeof map === 'object') {
    // Provider-scoped keys (partner refs on the custom route) win over the
    // historical bare-id key, which can be shared by several providers.
    if (typeof map[ref] === 'string') return map[ref];
    if (typeof map[id] === 'string') return map[id];
    // Canonical model ids (e.g. 'lingdt-decision-fast-1-0') are not stored
    // as map keys (only their full provider ref is). Resolve them by
    // normalized basename so decision/custom/non-chat models are not
    // mistaken for chat.
    const normalize = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const normId = normalize(id.replace(/:free$/i, ''));
    if (normId) {
      for (const [key, val] of Object.entries(map)) {
        if (typeof val !== 'string') continue;
        const keyNorm = normalize(String(key).split('/').pop().replace(/:free$/i, ''));
        if (keyNorm && keyNorm === normId) return val;
      }
    }
  }
  if (/^claude-/.test(id)) return 'messages';
  return typeof FALLBACK_ENDPOINTS[id] === 'string' ? FALLBACK_ENDPOINTS[id] : null;
}

/**
 * Wire protocol ('chat' | 'responses' | 'messages' | 'google' | 'systemone' |
 * 'decisions') for a model, from the config's top-level `protocol` map.
 * Parallel to endpointFor and resolved the same way (provider-scoped key,
 * then bare id, then normalized basename). `custom` is a ROUTE label, never
 * a protocol, so Rosetta eligibility must consult this. Defaults to null
 * (unknown) and is never coerced to `chat`: callers fall back to the
 * endpoint token with `protocolFor(config, model) ?? endpointFor(...)`.
 */
function protocolFor(config, model) {
  if (!model) return null;
  const ref = String(model).trim();
  const id = ref.split('/').pop();
  const map = config && config.protocol;
  if (map && typeof map === 'object') {
    if (typeof map[ref] === 'string') return map[ref];
    if (typeof map[id] === 'string') return map[id];
    const normalize = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const normId = normalize(id.replace(/:free$/i, ''));
    if (normId) {
      for (const [key, val] of Object.entries(map)) {
        if (typeof val !== 'string') continue;
        const keyNorm = normalize(String(key).split('/').pop().replace(/:free$/i, ''));
        if (keyNorm && keyNorm === normId) return val;
      }
    }
  }
  return null;
}

/** Provider-relative API base path published with the model's full endpoint URL. */
function endpointPathFor(config, model) {
  if (!model) return null;
  const ref = String(model).trim();
  const id = ref.split('/').pop();
  const paths = config && config.endpoint_paths;
  if (paths && typeof paths === 'object') {
    if (typeof paths[ref] === 'string') return paths[ref];
    if (typeof paths[id] === 'string') return paths[id];
  }
  // A cached config may predate endpoint_paths. Keep the known special
  // provider routes working during the cache TTL; default OpenAI routes
  // continue to inherit the live provider base.
  const endpoint = endpointFor(config, model);
  if (endpoint === 'google') return '/inference/google';
  if (endpoint === 'messages') {
    if (/^qwen3\.7-/.test(id)) return '/inference/go/anthropic/v1';
    if (/^claude-/.test(id) || /^qwen3\.(?:5|6|8)-/.test(id)) {
      return '/inference/anthropic/v1';
    }
  }
  return null;
}

/**
 * Wire protocols the virtual dispatch can actually serve. `chat`,
 * `responses` and `messages` go through the localhost proxy, which uses the
 * model's published endpoint base path when present; `google` dispatches
 * natively at its published root (per-model `.../google/v1beta/models/<id>`
 * routes); `custom` is the Console partner route
 * (`/inference/custom/<conn_id>`), also served by the proxy. `systemone`
 * needs a different base with no known package mapping,
 * and `null` (unknown — e.g. `omen-alpha` with no endpoint at all) inherits
 * the chat default: both are filtered to the next ranked model (see
 * refinePickForRoute). An explicit `fallbackModel` always wins.
 */
const ROUTABLE_ENDPOINTS = new Set(['chat', 'responses', 'messages', 'google', 'custom']);
function endpointRoutable(config, model) {
  if (!ROUTABLE_ENDPOINTS.has(endpointFor(config, model))) return false;
  // `custom` is a route, not a protocol: a custom row is only dispatchable when
  // its protocol is a chat-side one. `decisions`/`systemone` need their native
  // endpoint, which the chat dispatch cannot serve.
  const proto = protocolFor(config, model);
  if (proto === 'decisions' || proto === 'systemone') return false;
  return true;
}

/**
 * Rosetta eligibility for one ref: the wire protocol (protocolFor) first, the
 * endpoint token next, and the provider default (`chat`) only when neither
 * map knows the model. `custom`, `systemone`, `decisions` are excluded.
 */
function rosettaTarget(config, model) {
  const ep = endpointFor(config, model);
  const declared = protocolFor(config, model);
  const proto = declared ?? ep ?? 'chat';
  const ok = rosetta.canTranslateTarget(proto) && proto !== 'systemone' && proto !== 'custom';
  return { ok, proto, ep, reason: `unsupported protocol (${proto})` };
}

// Requested-media detection (pure, testable). File entries arrive as
// basename-ish strings (see v2 filesFromPrompt); message parts as OpenCode
// `{ type, name?, url?, mime? }` shapes plus legacy `{ parts }`/`content`.
const MEDIA_BY_EXT = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  bmp: 'image',
  avif: 'image',
  heic: 'image',
  pdf: 'pdf',
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  flac: 'audio',
  m4a: 'audio',
  aac: 'audio',
  opus: 'audio',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  avi: 'video',
};
function extOf(s) {
  const m = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(String(s ?? '').trim());
  return m ? m[1].toLowerCase() : '';
}
function detectMediaFromFiles(files) {
  const out = new Set();
  for (const f of Array.isArray(files) ? files : []) {
    if (typeof f !== 'string' || !f) continue;
    // MIME-ish strings ("application/pdf", "image/png") work too.
    const mime = /^([a-z]+)\//i.exec(f);
    if (mime) {
      const k = mime[1].toLowerCase();
      if (k === 'image') out.add('image');
      else if (k === 'audio') out.add('audio');
      else if (k === 'video') out.add('video');
      else if (/pdf/i.test(f)) out.add('pdf');
      continue;
    }
    const t = MEDIA_BY_EXT[extOf(f)];
    if (t) out.add(t);
    else if (/pdf/i.test(f)) out.add('pdf');
  }
  return [...out];
}
function detectMediaFromParts(parts) {
  const out = new Set();
  const walk = (p) => {
    if (p === undefined || p === null) return;
    if (typeof p === 'string') return;
    if (Array.isArray(p)) {
      p.forEach(walk);
      return;
    }
    if (typeof p !== 'object') return;
    const t = String(p.type ?? '').toLowerCase();
    if (t === 'image' || t === 'vision') {
      out.add('image');
      return;
    }
    if (t === 'audio') {
      out.add('audio');
      return;
    }
    if (t === 'video' || t === 'movie') {
      out.add('video');
      return;
    }
    if (t === 'file' || t === 'attachment' || t === 'document' || t === 'pdf') {
      const mime = String(p.mime ?? p.mimeType ?? p.mediaType ?? '');
      if (/^image\//i.test(mime)) out.add('image');
      else if (/pdf/i.test(mime)) out.add('pdf');
      else if (/^audio\//i.test(mime)) out.add('audio');
      else if (/^video\//i.test(mime)) out.add('video');
      else {
        const cand = String(p.name ?? p.filename ?? p.url ?? p.uri ?? p.path ?? '');
        const hit = MEDIA_BY_EXT[extOf(cand.split('?')[0])];
        if (hit) out.add(hit);
        else if (/pdf/i.test(cand)) out.add('pdf');
      }
      return;
    }
    if (p.parts) walk(p.parts);
    if (p.content) walk(p.content);
    if (p.data) walk(p.data);
  };
  walk(parts);
  return [...out];
}
/** Union of requested non-text media across prompt files + message parts. */
function collectMedia({ files, parts } = {}) {
  return [...new Set([...detectMediaFromFiles(files), ...detectMediaFromParts(parts)])];
}

/**
 * True when `model` may serve `media` (e.g. `['image']`, `['pdf']`).
 * `capabilitiesFor(modelRef)` returns the live catalog `input` array or
 * null when unknown — unknown is fail-open (kept), only a KNOWN
 * incompatible model is skipped. With no media requested everything passes.
 */
function modelSupportsMedia(model, media, capabilitiesFor) {
  if (!Array.isArray(media) || media.length === 0) return true;
  let caps = null;
  try {
    caps = capabilitiesFor ? capabilitiesFor(model) : null;
  } catch {
    return true;
  }
  if (!caps) return true;
  const have = new Set((Array.isArray(caps) ? caps : []).map((c) => String(c).toLowerCase()));
  return media.every((m) => {
    const k = String(m).toLowerCase();
    if (have.has(k)) return true;
    if (k === 'image' && have.has('vision')) return true;
    return false;
  });
}

/**
 * Route refinement: keep `model` when its endpoint is proxy-routable AND
 * it supports the requested `media`; otherwise walk the same tier's
 * best-to-worst ranking for the first candidate that does (skipping
 * freshly latched models and, under maxCost, provably over-budget rows —
 * unknown cost is fail-open). Never throws without fallback: no suitable
 * candidate keeps the original pick (the retry fail-soft still gets its
 * chance). An explicit `fallbackModel` pick is never refined here.
 */
function refinePickForRoute(entry, tier, model, { config, cacheDir, media, capabilitiesFor, maxCost, verbose, catalogIndex, requireRosetta } = {}) {
  if (!entry || !model) return model;
  const ranked = entry[`${tier}_ranked`];
  if (!Array.isArray(ranked) || ranked.length === 0) return model;
  const rosettaOk = (cand) => {
    if (!requireRosetta) return true;
    return rosettaTarget(config, cand).ok;
  };
  if (endpointRoutable(config, model) && modelSupportsMedia(model, media, capabilitiesFor) && rosettaOk(model)) return model;
  const reason = !endpointRoutable(config, model)
    ? `endpoint=${endpointFor(config, model) ?? 'unknown'}`
    : (!rosettaOk(model) ? `rosetta-unsupported-protocol=${rosettaTarget(config, model).proto ?? 'unknown'}` : `media=${(Array.isArray(media) ? media : []).join('+')}`);
  for (const row of ranked) {
    const cand = row && typeof row.model === 'string' ? row.model : '';
    if (!cand || cand === model) continue;
    if (!endpointRoutable(config, cand)) continue;
    if (!rosettaOk(cand)) continue;
    if (!modelSupportsMedia(cand, media, capabilitiesFor)) continue;
    if (isFreeQuotaFresh(cacheDir, undefined, cand)) continue;
    if (maxCost !== null && maxCost !== undefined) {
      let c = row.blended_cost;
      if ((typeof c !== 'number' || !Number.isFinite(c)) && catalogIndex) {
        // Slim ranked rows carry no cost: read it from the inventory index.
        const rows = rowsForModel(catalogIndex, cand);
        const slash = cand.indexOf('/');
        let pool = rows;
        if (slash > 0) {
          const exact = rows.filter((r) => r.provider === cand.slice(0, slash).toLowerCase() && r.id === cand.slice(slash + 1));
          if (exact.length) pool = exact;
        }
        const known = pool.map((r) => r.blended_cost).filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
        c = known.length ? Math.min(...known) : null;
      }
      if (typeof c === 'number' && Number.isFinite(c) && c > maxCost) continue;
    }
    if (verbose) console.log(`[modelselect] route-refine (${reason}) ${model} → ${cand}`);
    return cand;
  }
  if (verbose) console.log(`[modelselect] route-refine: no supporting candidate, keeping ${model} (${reason})`);
  return model;
}

/** Rejected v1 catalog rows, in rank order, with the gate that excluded each. */
function excludedV1Candidates({ entry, catalog, tier, availability, media, contextNeed = 0, maxCost = null, providers = null }) {
  if (!entry || !catalog) return [];
  // Legacy entries without rankings have nothing that was "checked" — the
  // tier go/free string is a hint, not a chain candidate.
  const lists = [entry.ranked, entry.go_ranked, entry.free_ranked];
  if (!lists.some((l) => Array.isArray(l) && l.length > 0)) return [];
  const index = indexCatalog(catalog);
  const mode = tier === 'free' ? 'free' : tier === 'go' ? 'go' : 'abs';
  const seen = new Set();
  const out = [];
  for (const ranked of rankedModels(entry, mode)) {
    for (const row of rowsForModel(index, ranked.model)) {
      if (!row.key || seen.has(row.key)) continue;
      seen.add(row.key);
      const reason = exclusionReason(row, { availability, providers, maxCost, media, contextNeed });
      if (reason) out.push({ ref: row.key, reason });
    }
  }
  return out;
}

function mergeExclusions(primary, secondary) {
  const seen = new Set();
  const out = [];
  for (const e of primary.concat(secondary)) {
    if (!e || !e.ref || seen.has(e.ref)) continue;
    seen.add(e.ref);
    out.push(e);
  }
  return out;
}

/** Resolve the final model string for a task-type + tier. Never throws without fallback. */
async function resolveModel({ taskType, opts, cacheDir, media, capabilitiesFor, catalog, registry: registryIn, availability, tried, tokenBudget, requireRosetta }) {
  const { config, source: source0, stale } = await loadConfig(opts, cacheDir);
  const fallbackModel = normalizeRef(opts.fallbackModel || '');
  let source = source0;
  // Provider-model v2 task table: an explicit legacy file when configured,
  // otherwise derived from the v1 config's `ranked` lists at the call site.
  // Fail-soft: derivation needs no network, so an unreachable v2 file only
  // loses to the derived view, never breaks resolution.
  let configV2 = null;
  try {
    configV2 = (await loadConfigV2(opts, cacheDir)).config || null;
  } catch {
    configV2 = null;
  }
  const { key, entry } = entryFor(config, taskType);
  // Free-tier soft-error latch, PER MODEL (quota 12h / rate-limit 1h;
  // see shared/freequota.js): Zen has no free-quota endpoint, so a real
  // exhaustion registers there; while THIS task's free candidate is
  // latched the pick falls to `go` (also across routing sync —
  // shared/routing.js reads the same file). Other tasks' free models are
  // unaffected.
  const go = (entry && entry.go) || '';
  const free = (entry && entry.free) || '';
  const freeExhausted = free
    ? isFreeQuotaFresh(cacheDir, undefined, free)
    : isFreeQuotaFresh(cacheDir); // no entry: report "something is latched"
  // Usage-snapshot verdict (proposals 1/2/4/7): fail-open, never throws.
  // The latch above is supreme for the free side; the snapshot only ever
  // vetoes `go`. Pinned tiers are never overridden — only recorded.
  let usage = null;
  try {
    const raw = availability && availability.usage ? availability.usage : readUsageLimits(cacheDir);
    usage = goVetoFromSnapshot(raw, { token: opts.token });
  } catch {
    usage = null;
  }
  if (!key || !entry) {
    if (fallbackModel) return { model: fallbackModel, taskType, tier: opts.tier, source: `${source}+fallback`, goOk: null, think: null, freeExhausted, usage, endpoint: endpointFor(config, fallbackModel), endpointPath: endpointPathFor(config, fallbackModel) };
    throw new Error(`No model configured for task-type='${taskType}'.`);
  }
  let tier = opts.tier;
  let goOk = null; // last quota-probe result; null when no probe ran
  if (tier === 'auto') {
    const order = opts.autoPreference === 'go-first' ? ['go', 'free'] : ['free', 'go'];
    if (!opts.token) {
      tier = 'free';
      if (opts.verbose) {
        // Once per process: a GUI host without a key would otherwise log this
        // on every turn. Points at the auth store, not the env var, because
        // that is the miss people hit (OpenChamber spawns its own server).
        if (!noTokenHinted) {
          noTokenHinted = true;
          console.log(
            `[modelselect] no token (source=${opts.tokenSource || 'none'}): tier=auto falls back to free. ` +
              "Set the 'token' option, export OPENCODE_API_KEY, or run /connect so the opencode key " +
              'lands in OpenCode auth.json.',
          );
        }
      }
    } else {
      if (opts.verbose) console.log(`[modelselect] token source=${opts.tokenSource || 'option'}`);
      goOk = await checkGoQuota(opts.token, opts.usageUrl, cacheDir);
      const vetoed = Boolean(usage && usage.veto);
      if (vetoed && usage && usage.limited && opts.verbose) {
        console.log(`[modelselect] go quota vetoed by usage snapshot (${usage.source || 'snapshot'}): ` +
          `monthly ${usage.percent === null ? '?' : Math.round(usage.percent) + '%'}${usage.budgetLimited ? ', budget limited' : ''}`);
      }
      if (freeExhausted && go && vetoed) {
        // Proposal 7: both sides spent — keep `go` and let the fail-soft
        // retry handle the real failure instead of flip-flopping to free.
        tier = 'go';
        if (opts.verbose) console.log('[modelselect] go vetoed + free latched (both spent) — keeping go, fail-soft handles it');
      } else if (freeExhausted && go) tier = 'go';
      else if (order[0] === 'free') tier = 'free';
      else if (vetoed) tier = 'free';
      else tier = goOk === false ? 'free' : 'go';
      if (tier === 'go' && !go) tier = 'free';
      if (tier === 'free' && !free) tier = 'go';
    }
  } else if (tier === 'free' && freeExhausted && go && opts.token) {
    // Pinned free with live evidence it is spent: the pin cannot work
    // during the latch window — fail soft to `go` (the key is what auths
    // it; without a token nothing else can work either, keep free).
    tier = 'go';
  }
  // A fresh latch on the chosen model means its free side is exhausted,
  // but `go` is often free itself by the free-first policy — that would
  // re-select the spent tier. Prefer the first paid `go_ranked` row
  // instead (best-to-worst).
  let model = tier === 'go' ? go : free;
  const modelLatched = model ? isFreeQuotaFresh(cacheDir, undefined, model) : false;
  if (modelLatched) {
    const paid = firstPaidModel(entry);
    const canUsePaid = Boolean(opts.token) || tier === 'go';
    if (paid && canUsePaid && isFreeModelString(model)) {
      tier = 'go';
      model = paid;
    }
  }
  if (!model) {
    if (fallbackModel) return { model: fallbackModel, taskType: key, tier, source: `${source}+fallback`, goOk, think: normalizeThink(entry.think), freeExhausted, usage, endpoint: endpointFor(config, fallbackModel), endpointPath: endpointPathFor(config, fallbackModel) };
    throw new Error(`No '${tier}' model for task-type='${key}'.`);
  }

  // Provider model v2 (preferred): the task names ONE model id and the
  // registry lists its free/paid provider variants. Resolution applies the
  // runtime preference (free-first/go-first) and the availability filters
  // inside `core/registry.js`; the first surviving variant becomes the pick.
  // The same registry/latch semantics as v1, so both layers agree on what is
  // usable. No v2 entry (or no usable variant) leaves the v1 path below
  // untouched — readers prefer v2 and fall back to v1.
  let chain = null;
  let sourceV2 = false;
  // Kept for the terminal fallback report: every candidate the chain
  // rejected, with the exact gate that rejected it. Computed lazily below —
  // a successful pick never reports it, and building the rejected pool is
  // the expensive part of the v2 path.
  let exclusions = [];
  let v2ReportArgs = null;
  const rosettaExcluded = [];
  const v2Task = taskEntryV2(configV2 || config, taskType);
  if (v2Task) {
    let registry = registryIn || null;
    if (!registry) {
      try {
        registry = await loadRegistryFor(opts, cacheDir);
      } catch {
        registry = null;
      }
    }
    if (registry) {
      try {
        const v2Args = {
          taskEntry: v2Task.entry,
          registry,
          availability: availability || null,
          preference: opts.autoPreference,
          tier: tier === 'free' ? 'free' : tier === 'go' ? 'go' : null,
          media,
          contextNeed: tokenBudget || 0,
          maxCost: opts.maxCost,
          providers: Array.isArray(opts.availableProviders) && opts.availableProviders.length > 0 ? opts.availableProviders : null,
          // Dispatch path this chain feeds: auto-rosetta always presents
          // Responses; every other anchor dispatches chat through the proxy.
          protocol: requireRosetta ? 'responses' : 'chat',
        };
        chain = buildV2Chain(v2Args);
        // Remember the args for the report below: the rejected pool is only
        // built when this pick actually needs to explain itself.
        v2ReportArgs = v2Args;
        if (Array.isArray(tried) && tried.length > 0) {
          const done = new Set(tried.map((t) => refKey(t)).filter(Boolean));
          chain = (Array.isArray(chain) ? chain : []).filter(
            (c) => !done.has(refKey(c.ref ?? `${c.provider}/${c.model}`)),
          );
        }
        if (requireRosetta && Array.isArray(chain) && chain.length > 0) {
          const needsReasoning = Boolean(v2Task?.model_types?.includes('reasoning'));
          const kept = [];
          for (const c of chain) {
            const ref = refKey(c.ref ?? `${c.provider}/${c.model}`);
            const target = rosettaTarget(config, ref);
            if (!target.ok) {
              rosettaExcluded.push({ ref, reason: target.reason });
              continue;
            }
            if (needsReasoning && (target.proto === 'messages' || target.proto === 'google')) {
              // Reasoning traces are unrepresentable on messages/google
              // targets (fail-closed rosetta contract), so such candidates
              // are skipped for reasoning-requiring tasks instead of failing
              // every request on translation.
              rosettaExcluded.push({ ref, reason: `reasoning unrepresentable on target '${target.proto}'` });
              continue;
            }
            kept.push(c);
          }
          chain = kept;
          if (chain.length === 0) {
            if (opts.verbose) console.log('[modelselect] registry chain empty after rosetta protocol filter');
          }
        }
        if (Array.isArray(chain) && chain.length > 0) {
          sourceV2 = true;
          const first = chain[0];
          const refStr = refKey(`${first.provider}/${first.model}`);
          if (opts.verbose && refStr !== model) {
            console.log(`[modelselect] registry pick ${model} → ${refStr} (${first.class})`);
          }
          model = refStr;
          tier = first.class === 'free' ? 'free' : 'go';
          source = `${source}+v2`;
        } else {
          chain = null;
        }
      } catch (err) {
        if (opts.verbose) console.log(`[modelselect] registry skipped: ${err?.message ?? err}`);
        chain = null;
      }
    }
  }

  // Provider chain (F4, v1 fallback): expand the task's ranked list into
  // concrete provider/model candidates through the shared core
  // (`core/chain.js` — the SAME algorithm the GitHub Action runs), applying
  // the live availability (enabled flags, Go spend, free latches), the
  // provider allowlist, media/context/budget filters. The pick becomes the
  // first surviving chain row; `tried` refs (per-session failover history)
  // are skipped. Without a catalog (or an empty chain) the legacy tier logic
  // above stands untouched.
  const rankedLists = [entry.ranked, entry.go_ranked, entry.free_ranked];
  const hasRanked = rankedLists.some((l) => Array.isArray(l) && l.length > 0);
  if (!sourceV2 && catalog && entry && hasRanked) {
    try {
      chain = buildChain({
        entry,
        catalog,
        availability: availability || null,
        mode: tier === 'free' ? 'free' : tier === 'go' ? 'go' : 'abs',
        preference: opts.autoPreference,
        media,
        contextNeed: tokenBudget || 0,
        maxCost: opts.maxCost,
        providers: Array.isArray(opts.availableProviders) && opts.availableProviders.length > 0 ? opts.availableProviders : null,
        protocol: requireRosetta ? 'responses' : 'chat',
      });
      if (Array.isArray(tried) && tried.length > 0) {
        const done = new Set(tried.map((t) => refKey(t)).filter(Boolean));
        chain = (Array.isArray(chain) ? chain : [])
          .filter((c) => !done.has(refKey(c.ref ?? `${c.provider}/${c.model}`)));
      }
      if (requireRosetta && Array.isArray(chain) && chain.length > 0) {
        const needsReasoning = Boolean(entry?.model_types?.includes('reasoning'));
        const kept = [];
        for (const c of chain) {
          const ref = refKey(c.ref ?? `${c.provider}/${c.model}`);
          const target = rosettaTarget(config, ref);
          if (!target.ok) {
            rosettaExcluded.push({ ref, reason: target.reason });
            continue;
          }
          if (needsReasoning && (target.proto === 'messages' || target.proto === 'google')) {
            rosettaExcluded.push({ ref, reason: `reasoning unrepresentable on target '${target.proto}'` });
            continue;
          }
          kept.push(c);
        }
        chain = kept;
        if (chain.length === 0) {
          if (opts.verbose) console.log('[modelselect] v1 chain empty after rosetta protocol filter');
        }
      }
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] chain build skipped: ${err?.message ?? err}`);
      chain = null;
    }
  }
  let chainRefs = [];
  if (Array.isArray(chain) && chain.length > 0) {
    const pick = chain[0];
    chainRefs = [refKey(pick.ref ?? `${pick.provider}/${pick.model}`)];
    const refStr = refKey(`${pick.provider}/${pick.model}`);
    if (refStr !== model) {
      if (opts.verbose) console.log(`[modelselect] chain pick ${model} → ${refStr}`);
      model = refStr;
      tier = pick.class === 'free' ? 'free' : 'go';
    }
  }
  // Budget cap (mirrors the action): an over-budget pick is replaced by the
  // best-scoring ranked model within budget. Fail-soft by contract, like every
  // other quota gate in the plugin: a missing ranking or an empty fitting set
  // keeps the current pick (already the chain head) instead of throwing into
  // the turn. An explicit `fallbackModel` is used when the cap leaves nothing,
  // because the user named it. The v2 chain already applied `maxCost` to its
  // variants.
  if (!sourceV2 && opts.maxCost !== null && opts.maxCost !== undefined) {
    let budgeted = null;
    try {
      const budgetIndex = catalog ? indexCatalog(catalog) : null;
      budgeted = selectWithinBudget(entry, key, tier, model, opts.maxCost, budgetIndex);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] max-cost skipped: ${err.message}`);
      budgeted = null;
    }
    if (budgeted && !budgeted.model) {
      const hint = `No '${tier}' model for task-type='${key}' fits max-cost=${opts.maxCost} (${budgeted.hint})`;
      if (fallbackModel) {
        if (opts.verbose) console.log(`[modelselect] ${hint}; using fallbackModel.`);
        model = fallbackModel;
        source = `${source}+fallback`;
      } else if (opts.verbose) {
        console.log(`[modelselect] ${hint}; keeping ${model} (fail-soft).`);
      }
    } else if (budgeted && budgeted.model) {
      if (budgeted.model !== model && opts.verbose) {
        console.log(`[modelselect] over max-cost=${opts.maxCost} → ${budgeted.model} ($${budgeted.cost}/1M)`);
      }
      model = budgeted.model;
    }
  }
  // Route refinement (protocol + media): keep `model` when its endpoint is
  // proxy-routable AND it supports the requested `media`; otherwise walk
  // the same tier's ranking for the first candidate that does. An explicit
  // `fallbackModel` pick is never refined (the user named it; the retry
  // fail-soft still gets its chance on a real failure).
  const requestedMedia = Array.isArray(media) ? media.filter((m) => typeof m === 'string' && m) : [];
  const isFallback = Boolean(fallbackModel) && refKey(model) === fallbackModel;
  const modelEndpoint = endpointFor(config, model);
  const modelProtocol = protocolFor(config, model) ?? modelEndpoint ?? 'chat';
  const needsRosettaRefine = requireRosetta && (!rosetta.canTranslateTarget(modelProtocol) || modelProtocol === 'custom' || modelProtocol === 'systemone');
  if (!isFallback && (requestedMedia.length > 0 || !endpointRoutable(config, model) || needsRosettaRefine)) {
    const refined = refinePickForRoute(entry, tier, model, {
      config,
      cacheDir,
      media: requestedMedia,
      capabilitiesFor,
      maxCost: opts.maxCost,
      verbose: opts.verbose,
      catalogIndex: catalog ? indexCatalog(catalog) : null,
      requireRosetta,
    });
    if (refined !== model) {
      model = refined;
      source = `${source}+routed`;
    }
  }
  // `chainAll` is the full tried-filtered candidate list (refs). The plugin's
  // failover uses it to pick the next untried candidate and to detect when
  // every candidate is exhausted, without rebuilding the chain here.
  const chainAllRefs = (Array.isArray(chain) ? chain : [])
    .map((c) => (c ? refKey(c.ref ?? `${c.provider}/${c.model}`) : ''))
    .filter(Boolean);
  // Price + chain position for the per-turn chat line: cost comes from the
  // winning chain row (blended $/1M, null when unknown); position is
  // (tried + 1) / (tried + remaining) so a failover shows e.g. #20/20.
  let pickCost = null;
  try {
    const want = refKey(model);
    const row = (Array.isArray(chain) ? chain : []).find((c) => c && refKey(c.ref ?? `${c.provider}/${c.model}`) === want);
    const rawCost = row ? (row.cost ?? row.blended_cost) : null;
    if (typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost >= 0) pickCost = rawCost;
  } catch { pickCost = null; }
  // Upstream-inventory match (non-breaking half): when no usable chain row
  // picked AND `model` is itself inventory-rejected, prefer an
  // inventory-present explicit `fallbackModel`. We do NOT throw here:
  // `http.request`'s `inventoryRejects` + `recordModelMiss` + catalog-miss
  // retry own the catalog-miss recovery, and `resolveModel` historically
  // returns an unusable tier ref for them to filter. The non-contradictory
  // reporting lives in `formatFailoverSummary`. No live inventory fails open.
  if (!isFallback && fallbackModel && (chainAllRefs.length === 0)) {
    try {
      const mref = splitModelRefStrict(model);
      const mrow = mref ? { providerID: mref.providerID, id: mref.id } : { ref: model };
      if (!modelPresent(availability || null, mrow)) {
        const fref = splitModelRefStrict(fallbackModel);
        const frow = fref ? { providerID: fref.providerID, id: fref.id } : { ref: fallbackModel };
        if (modelPresent(availability || null, frow)) {
          model = fallbackModel;
          source = `${source}+fallback`;
        }
      }
    } catch {
      // never let a malformed ref break routing; fail open
    }
  }
  const triedCount = Array.isArray(tried) ? tried.length : 0;
  const chainLen = chainAllRefs.length > 0 ? triedCount + chainAllRefs.length : null;
  const chainPos = chainAllRefs.length > 0 ? triedCount + 1 : null;
  // A fallback pick is a failure report too: the chain was non-empty, but
  // none of its rows won, so explain the rejected rows in chat as well.
  const fromFallback = isFallback || source.includes('+fallback');
  const reportExclusions = chainAllRefs.length === 0 || fromFallback;
  if (reportExclusions) {
    // Deferred from the v2 branch above: only a terminal/fallback report
    // needs the rejected pool (a non-empty chain can still end on
    // fallbackModel — budget/route — and those exclusions are why it moved).
    if (v2ReportArgs) {
      try {
        exclusions = excludedVariants(v2ReportArgs);
      } catch {
        exclusions = [];
      }
    }
    if (!sourceV2) {
      exclusions = mergeExclusions(
        exclusions,
        excludedV1Candidates({
          entry,
          catalog,
          tier,
          availability: availability || null,
          media: requestedMedia,
          maxCost: opts.maxCost,
          providers: Array.isArray(opts.availableProviders) && opts.availableProviders.length > 0 ? opts.availableProviders : null,
        }),
      );
    }
  }
  if (rosettaExcluded.length > 0) {
    exclusions = mergeExclusions(rosettaExcluded, exclusions);
  }
  if (opts.verbose && Array.isArray(exclusions) && exclusions.length > 0) {
    console.log(`[modelselect] unusable models: ${exclusions.map((e) => `${e.ref} (${e.reason || 'unavailable'})`).join(', ')}; using ${model} (endpoint=${endpointFor(config, model) ?? 'unknown'})`);
  }
  return { model, taskType: key, tier, source, stale: stale ?? false, goOk, think: normalizeThink(entry.think), freeExhausted: freeExhausted || modelLatched, usage, endpoint: endpointFor(config, model), endpointPath: endpointPathFor(config, model), protocol: protocolFor(config, model), media: requestedMedia, chain: chainRefs, chainAll: chainAllRefs, excluded: reportExclusions ? exclusions : [], cost: pickCost, chainPos, chainLen };
}

module.exports = {
  normalizeOptions,
  formatAnnounce,
  formatFallbackSummary,
  formatFailoverSummary,
  usageNote,
  shouldAnnounce,
  loadConfig,
  loadConfigV2,
  loadCatalogFor,
  loadRegistryFor,
  isCacheFresh,
  resolveModel,
  endpointPathFor,
  splitModelRef: splitModelRefStrict,
  checkGoQuota,
  clearQuotaCache,
  monthlyResetAt,
  endpointFor,
  protocolFor,
  rosettaTarget,
  endpointRoutable,
  detectMediaFromFiles,
  detectMediaFromParts,
  collectMedia,
  modelSupportsMedia,
  refinePickForRoute,
  DEFAULT_CONFIG_URL,
  DEFAULT_CONFIG_V2_URL,
};
