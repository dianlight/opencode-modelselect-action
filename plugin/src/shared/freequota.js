'use strict';

/**
 * Free-tier soft-error latch (fail-soft detection).
 *
 * OpenCode Zen publishes no free-quota endpoint (upstream
 * anomalyco/opencode#18648 is still open), so exhaustion can only be
 * observed from a real failed request — there is deliberately NO probe
 * here. When a free-side model call comes back exhausted the plugin
 * registers the failure once:
 *
 * - `<cacheDir>/free-quota.json` = PER-MODEL latches:
 *   `{ version: 2, models: { "<provider/model>": { at, until, kind,
 *      detail, updatedAt } } }`. `at` is the FIRST detection for that
 *   model and `until` is the deadline. Kind-derived windows: quota
 *   exhaustion uses FREE_QUOTA_TTL_MS (12h), a paid-side limit uses
 *   PAID_LIMIT_TTL_MS (12h), transient rate limiting uses
 *   SHARED_RATE_LIMIT_TTL_MS (10m, the account-wide backoff) and a
 *   rejected key (auth) uses FREE_RATE_LIMIT_TTL_MS (1h). An explicit
 *   `until`/`ttlMs` from the failover decision wins over the kind table
 *   (one TTL truth: `decideFailover().latch.ttlMs`).
 *
 *   A fresh latch never shortens: a stronger failure escalates it to
 *   `max(existingUntil, now + arriving ttl)` (an explicit decision TTL may
 *   also extend it), and the kind upgrades by priority
 *   exhaustion ≈ paid-limit > auth > rate-limit (a weaker failure never
 *   downgrades it, an equal one keeps the stored label). A same-kind
 *   repeat keeps the first-detection window. After `until`
 *   the latch clears and the next real failure may register again (the
 *   "new check"). A latch only affects ITS model: other models keep
 *   routing normally. The key `'*'` is the legacy global latch (a
 *   model-less v1 entry still read through `latchEntries` in
 *   shared/routing.js) and affects every free model.
 * - Consumers of a fresh entry for the model at hand:
 *     - `shared/routing.js` syncs that task's `routing.json` row to the
 *       `go` side (OpenChamber's Jev categories follow),
 *     - `shared/select.js` resolves the pick to `go` while fresh.
 *
 * Fingerprint mirrors the field-tested free-probe classification in
 * `core/probe.js` (`classifyFreeProbe`, fail-closed action variant):
 * 402/429 are the
 * quota-spent statuses. A bare 503/529 on a live conversation is usually
 * transient overload — and a 12h latch is expensive — so those and other
 * 4xx statuses only count with quota wording in the body. A rate-limit
 * signal, including "Rate limit exceeded. Please try again later.",
 * instead receives the shorter rate-limit window. 401 is auth,
 * never exhaustion.
 *
 * Node-only (fs). The pure side (`freeQuotaFresh`, the latch matchers and
 * the failure classifiers) lives in the shared core (`core/free-quota.js`,
 * vendored under `shared/core/` and re-exported by `shared/routing.js`).
 * Nothing here ever throws: a soft-error latch must never break a turn.
 */

const fs = require('node:fs');
const path = require('node:path');
const { normalizeRef } = require('./core/chain');
const {
  FREE_QUOTA_FILE,
  FREE_QUOTA_TTL_MS,
  freeQuotaFresh,
  latchEntries,
  latchKeyApplies,
} = require('./routing');
const {
  FREE_RATE_LIMIT_TTL_MS,
  SHARED_RATE_LIMIT_TTL_MS,
  EXHAUST_BODY_RE,
  RATE_LIMIT_BODY_RE,
  RATE_LIMIT_MESSAGE_RE,
  UNAVAILABLE_MODEL_RE,
  ACCESS_DISABLED_RE,
  MODEL_UNAVAILABLE_RE,
  DEPRECATED_MODEL_RE,
  PROTOCOL_MISMATCH_RE,
  mismatchHaystack,
  isProtocolMismatch,
  classifyFreeExhaustion,
  classifyFreeFailure,
  isFreeModelRef,
} = require('./core/free-quota');

const FREE_QUOTA_BASENAME = path.basename(FREE_QUOTA_FILE);
const TRIGGER_REF_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+$/;
// Paid/external models have no quota API either: a real limit failure is the
// only evidence. Keep them out of the chain for the same window as spent
// quota so a new prompt does not walk the same dead ref again.
const PAID_LIMIT_TTL_MS = FREE_QUOTA_TTL_MS;

// Latch kinds: the failover decision table names the free kind
// 'free-exhausted', older writers stored 'exhausted'/'quota', and some
// callers spell 'rate-limited'. Everything folds into the four windows the
// latch knows; an unknown kind keeps the historical exhaustion default.
const LATCH_KIND_ALIASES = {
  exhaustion: 'exhaustion',
  exhausted: 'exhaustion',
  'free-exhausted': 'exhaustion',
  quota: 'exhaustion',
  'rate-limit': 'rate-limit',
  'rate-limited': 'rate-limit',
  rate_limited: 'rate-limit',
  'paid-limit': 'paid-limit',
  paid: 'paid-limit',
  auth: 'auth',
};

// Escalation priority: a stronger arriving kind may replace the stored one,
// an equal rank keeps it, a weaker one never downgrades. Exhaustion and
// paid-limit share the top rank because both are the 12h quota window (the
// free/paid side of the same condition) and a tie must not relabel it.
const LATCH_KIND_RANK = { 'rate-limit': 1, auth: 2, exhaustion: 3, 'paid-limit': 3 };

function normalizeLatchKind(kind) {
  const k = String(kind ?? '').trim().toLowerCase();
  return LATCH_KIND_ALIASES[k] || 'exhaustion';
}

function latchTtlMs(kind) {
  if (kind === 'rate-limit') return SHARED_RATE_LIMIT_TTL_MS;
  if (kind === 'auth') return FREE_RATE_LIMIT_TTL_MS;
  if (kind === 'paid-limit') return PAID_LIMIT_TTL_MS;
  return FREE_QUOTA_TTL_MS;
}

function freeQuotaFile(cacheDir) {
  return path.join(String(cacheDir), FREE_QUOTA_BASENAME);
}

/** Read the raw latch file; missing/unusable files read as null. Never throws. */
function readFreeQuota(cacheDir) {
  if (!cacheDir) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(freeQuotaFile(cacheDir), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * True while a latch is fresh for `model` ("provider/model"; bare ids
 * tolerated). With no `model` argument any fresh latch counts (legacy
 * callers / "is something latched?" probes). Keyed per model: an
 * exhausted model never suspends its siblings; the legacy global `'*'`
 * entry applies to every free model. Missing/unusable files read as
 * false. `now` is injectable for tests (defaults to Date.now()).
 */
function isFreeQuotaFresh(cacheDir, now, model) {
  if (!cacheDir) return false;
  const t = now === undefined ? Date.now() : now;
  const fresh = latchEntries(readFreeQuota(cacheDir)).filter((e) => freeQuotaFresh(e, t));
  if (!fresh.length) return false;
  const s = String(model ?? '').trim();
  if (!s) return true;
  for (let i = 0; i < fresh.length; i++) {
    if (latchKeyApplies(fresh[i].key, s)) return true;
  }
  return false;
}

/**
 * Register a soft error for ONE model. `kind` is `'exhaustion'` for
 * spent quota, `'rate-limit'` for transient rate limiting,
 * `'paid-limit'` for a paid/external side limit, or `'auth'` for a
 * rejected key; `model` is
 * the `"provider/model"` key (a missing model latches the legacy global
 * `'*'` entry).
 *
 * Kind aliases are normalized before anything is stored: the failover
 * decision table names the free kind `'free-exhausted'`, older writers
 * stored `'exhausted'`/`'quota'`, and a `'rate-limited'` spelling folds
 * into `'rate-limit'`; an unknown kind keeps the historical exhaustion
 * default.
 *
 * Windows: `until`/`ttlMs` on `fields` are used verbatim when provided
 * (the failover decision already computed the TTL, so its `latch.ttlMs`
 * wins over the kind table below); otherwise the kind decides
 * (rate-limit 10m, auth 1h, paid-limit/exhaustion 12h).
 *
 * A fresh latch is escalated, never shortened: a stronger kind replaces a
 * weaker one (exhaustion ≈ paid-limit > auth > rate-limit; equal keeps the
 * stored label) and `until` becomes `max(existingUntil, now + ttl)`. A
 * same-kind repeat without an explicit decision TTL keeps the
 * first-detection window (no sliding), while an explicit `until`/`ttlMs`
 * may extend it (reset-aware windows). So repeated or stronger evidence
 * keeps the model latched while it keeps failing, but a single stale
 * failure still expires on its own. An expired latch starts a new window
 * at `now`. Other models' entries are preserved (expired ones are pruned).
 * Returns the stored entry (with `key` + `model`), or null when it could
 * not be written. Never throws.
 */
function markFreeQuota(cacheDir, fields = {}, now = Date.now()) {
  if (!cacheDir) return null;
  try {
    const prevEntries = latchEntries(readFreeQuota(cacheDir));
    const modelRaw = fields.model == null ? '' : String(fields.model).trim();
    const key = modelRaw || '*';
    const prev = prevEntries.find((e) => e.key === key) || null;
    const fresh = prev ? freeQuotaFresh(prev, now) : false;
    const kind = normalizeLatchKind(fields.kind);
    const prevKind = fresh ? normalizeLatchKind(prev.kind) : null;
    // Priority upgrade only: a weaker arriving kind never relabels a fresh
    // stronger latch; an equal rank keeps the stored label (stable report).
    const upgraded = fresh && LATCH_KIND_RANK[kind] > LATCH_KIND_RANK[prevKind];
    const windowKind = fresh ? (upgraded ? kind : prevKind) : kind;
    const explicitTtl =
      typeof fields.ttlMs === 'number' && Number.isFinite(fields.ttlMs) && fields.ttlMs > 0
        ? fields.ttlMs
        : null;
    const explicitUntil =
      typeof fields.until === 'number' && Number.isFinite(fields.until) && fields.until > 0
        ? fields.until
        : null;
    const candidateUntil = explicitUntil !== null
      ? explicitUntil
      : now + (explicitTtl !== null ? explicitTtl : latchTtlMs(kind));
    const at = fresh ? Number(prev.at) : now;
    // Escalate only on a stronger kind, or on an explicit absolute until (a
    // reset-aware window): a plain same-kind repeat keeps the first-detection
    // window, and nothing ever shortens. An explicit ttlMs on every stateless
    // failure is not a reset — honouring it here slides the latch each time
    // the same candidate is retried.
    const escalating = fresh && (upgraded || explicitUntil !== null);
    let until;
    if (!fresh) until = candidateUntil;
    else if (escalating) until = Math.max(Number(prev.until), candidateUntil);
    else until = Number(prev.until);
    const entry = {
      at,
      until,
      kind: windowKind,
      detail: String(fields.detail ?? '').slice(0, 200),
      updatedAt: now,
    };
    // Preserve every other model's still-fresh entry; expired ones die here.
    const models = {};
    for (let i = 0; i < prevEntries.length; i++) {
      const e = prevEntries[i];
      if (e.key === key || !freeQuotaFresh(e, now)) continue;
      models[e.key] = { at: e.at, until: e.until, kind: e.kind, detail: e.detail, ...(e.triggerRef ? { triggerRef: e.triggerRef } : {}), updatedAt: e.updatedAt };
    }
    const triggerRef = typeof fields.triggerRef === 'string' && TRIGGER_REF_RE.test(fields.triggerRef.trim())
      ? normalizeRef(fields.triggerRef.trim())
      : null;
    if (triggerRef) entry.triggerRef = triggerRef;
    models[key] = entry;
    fs.mkdirSync(String(cacheDir), { recursive: true });
    fs.writeFileSync(freeQuotaFile(cacheDir), JSON.stringify({ version: 2, models }), 'utf8');
    return { version: 2, key, model: key === '*' ? null : key, ...entry };
  } catch {
    return null;
  }
}

/**
 * Remove selected latch keys (and prune expired ones), preserving every other
 * fresh entry. Used by the rate-limit wait-and-retry path after its bounded
 * sleep so the trigger ref can actually be dispatched again. Never throws.
 */
function clearFreeQuotaKeys(cacheDir, keys, now = Date.now()) {
  if (!cacheDir) return false;
  const drop = new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean).map(String));
  if (!drop.size) return false;
  try {
    const prevEntries = latchEntries(readFreeQuota(cacheDir));
    const models = {};
    let removed = false;
    for (let i = 0; i < prevEntries.length; i++) {
      const e = prevEntries[i];
      if (drop.has(e.key)) { removed = true; continue; }
      if (!freeQuotaFresh(e, now)) continue;
      models[e.key] = { at: e.at, until: e.until, kind: e.kind, detail: e.detail, ...(e.triggerRef ? { triggerRef: e.triggerRef } : {}), updatedAt: e.updatedAt };
    }
    if (!removed) return false;
    fs.mkdirSync(String(cacheDir), { recursive: true });
    fs.writeFileSync(freeQuotaFile(cacheDir), JSON.stringify({ version: 2, models }), 'utf8');
    return true;
  } catch {
    return false;
  }
}

// cacheDir -> { stamp, table }: stamp is `mtimeMs:size`, so a rewritten
// config invalidates without a reparse. Called once per failover attempt
// (isFreeModelRef per candidate), so the parse is memoized instead of
// repeated on every attempt.
const modelTableCache = new Map();

/**
 * The task-model table (`{ name: { go, free } }`) from the plugin's
 * model-config cache; null when absent/unusable (callers then fall back
 * to the `-free` suffix heuristic in `isFreeModelRef`). Memoized on the
 * file's mtime+size.
 */
function readModelTable(cacheDir) {
  if (!cacheDir) return null;
  const dir = String(cacheDir);
  const file = path.join(dir, 'model-config-cache.json');
  try {
    const st = fs.statSync(file);
    const stamp = `${st.mtimeMs}:${st.size}`;
    const cached = modelTableCache.get(dir);
    if (cached && cached.stamp === stamp) return cached.table;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const cfg = raw && typeof raw === 'object' ? raw.config : null;
    const table = cfg && typeof cfg === 'object' ? cfg['task-types'] ?? cfg.task_types : null;
    const out = table && typeof table === 'object' && !Array.isArray(table) ? table : null;
    modelTableCache.set(dir, { stamp, table: out });
    return out;
  } catch {
    modelTableCache.delete(dir);
    return null;
  }
}

/** Drop the memoized task-model tables (tests / after external writes). */
function clearModelTableCache() {
  modelTableCache.clear();
}

module.exports = {
  FREE_QUOTA_BASENAME,
  FREE_RATE_LIMIT_TTL_MS,
  PAID_LIMIT_TTL_MS,
  EXHAUST_BODY_RE,
  RATE_LIMIT_BODY_RE,
  RATE_LIMIT_MESSAGE_RE,
  UNAVAILABLE_MODEL_RE,
  ACCESS_DISABLED_RE,
  MODEL_UNAVAILABLE_RE,
  DEPRECATED_MODEL_RE,
  PROTOCOL_MISMATCH_RE,
  mismatchHaystack,
  isProtocolMismatch,
  classifyFreeExhaustion,
  classifyFreeFailure,
  isFreeModelRef,
  isFreeQuotaFresh,
  normalizeLatchKind,
  markFreeQuota,
  clearFreeQuotaKeys,
  readFreeQuota,
  readModelTable,
  clearModelTableCache,
};
