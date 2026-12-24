'use strict';

/**
 * Selection chain — shared pure decision core (no dependencies).
 *
 * Vendored into `github-action/src/shared/core/` and
 * `plugin/src/shared/core/` by `scripts/build-core.js`; edit `core/`,
 * never the vendored copies.
 *
 * One algorithm for both consumers (the GitHub Action preselects, the
 * plugin re-picks every turn). The inputs differ only in how availability
 * is known:
 *   - action: static availability (declared providers, Go plan, budgets
 *     when the console answers)
 *   - plugin: live availability (enabled models, quota meters, budgets,
 *     per-model failure latches)
 *
 * A chain is an ordered list of `{ provider, model, ref, canonical, class,
 * cost, score }` candidates for ONE task type, best first. The first entry
 * is the pick; every later entry is the failover.
 *
 * Rules (identical in both consumers):
 *   - candidates are the catalog rows of each ranked model, in rank order;
 *     within one model the cheapest provider variant comes first;
 *   - a row must pass the availability filters: provider allowed and
 *     reachable, model present in the live inventory (when known),
 *     model not latched, budget remaining, context window large
 *     enough, requested input media supported (unknown = fail-open), cost
 *     within `maxCost` when known;
 *   - tier (`free` / `go`) is a partition of the chain, never a separate
 *     ranking: `free-first` walks free then paid, `go-first` the reverse,
 *     `abs` walks by score across both.
 */

const { indexCatalog, rowsForModel, classOf, normalizeModelTypes } = require('./catalog');

const TIER_CLASSES = {
  free: ['free'],
  paid: ['go-plan', 'zen-paid', 'external'],
};

/** Normalize a `provider/model` string; provider is case-insensitive, model ids stay exact. */
function normalizeRef(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '';
  const slash = s.indexOf('/');
  if (slash <= 0) return s;
  const provider = s.slice(0, slash).trim().toLowerCase();
  const model = s.slice(slash + 1).trim();
  return provider && model ? `${provider}/${model}` : s;
}

/** Stable `provider/model` key for a ref string or a model row. */
function refKey(value) {
  if (value && typeof value === 'object') {
    const provider = String(value.provider ?? value.providerID ?? '').trim().toLowerCase();
    const model = String(value.id ?? value.modelID ?? value.model ?? '').trim();
    return provider && model ? `${provider}/${model}` : '';
  }
  return normalizeRef(value);
}

// Normalized key Sets are rebuilt by every membership probe, but the same
// availability/inventory lists are probed once per candidate row. Cache the
// Set per list object (WeakMap — entries die with their list).
//
// Cache entries carry a content signature (length/size plus a hash of the
// normalized keys) so that in-place mutation (push/splice/index assignment,
// Set/Map add/delete) transparently invalidates the cached Set instead of
// returning stale results. Unchanged lists keep returning the identical
// cached Set, preserving the performance benefit. Callers may still replace
// lists wholesale; both paths are safe.
const KEYS_IN_CACHE = new WeakMap();

function strHash(value) {
  let h = 0;
  const s = String(value == null ? '' : value);
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  }
  return h;
}

function listSignature(list) {
  if (Array.isArray(list)) {
    let h = list.length >>> 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const raw = v && typeof v === 'object' && (v.key != null || v.ref != null) ? (v.key ?? v.ref) : v;
      const key = refKey(raw);
      h = (Math.imul(h, 31) + (key ? strHash(key) : 1)) >>> 0;
    }
    return 'a:' + list.length + ':' + h;
  }
  if (list instanceof Set) {
    let h = list.size >>> 0;
    for (const v of list) {
      const raw = v && typeof v === 'object' && (v.key != null || v.ref != null) ? (v.key ?? v.ref) : v;
      const key = refKey(raw);
      h = (Math.imul(h, 31) + (key ? strHash(key) : 1)) >>> 0;
    }
    return 's:' + list.size + ':' + h;
  }
  if (list instanceof Map) {
    let h = list.size >>> 0;
    for (const [k, v] of list) {
      const rawK = k && typeof k === 'object' && (k.key != null || k.ref != null) ? (k.key ?? k.ref) : k;
      const rawV = v && typeof v === 'object' && (v.key != null || v.ref != null) ? (v.key ?? v.ref) : v;
      h = (Math.imul(h, 31) + strHash(refKey(rawK))) >>> 0;
      h = (Math.imul(h, 31) + strHash(refKey(rawV))) >>> 0;
    }
    return 'm:' + list.size + ':' + h;
  }
  // No reliable cheap signature for arbitrary objects: fall back to the
  // original never-invalidate behaviour (replace-only semantics).
  return null;
}

function keysInUncached(list) {
  const out = new Set();
  const add = (v) => {
    const raw = v && typeof v === 'object' && (v.key != null || v.ref != null) ? (v.key ?? v.ref) : v;
    const key = refKey(raw);
    if (key) out.add(key);
  };
  if (!list) return out;
  if (typeof list.forEach === 'function' && !(typeof list === 'string')) {
    // Set, array, Map keys: Map.forEach passes value,key; only key/value both scanned safely.
    try {
      list.forEach((a, b) => { add(a); add(b); });
      return out;
    } catch { /* fall through */ }
  }
  if (Array.isArray(list)) { for (const v of list) add(v); return out; }
  add(list);
  return out;
}

function keysIn(list) {
  // Only objects can key a WeakMap; primitives are cheap to normalize.
  if (list && typeof list === 'object') {
    const sig = listSignature(list);
    const cached = KEYS_IN_CACHE.get(list);
    if (cached && (sig === null || sig === cached.sig)) {
      return cached.set;
    }
    const built = keysInUncached(list);
    KEYS_IN_CACHE.set(list, { set: built, sig });
    return built;
  }
  return keysInUncached(list);
}

function hasKey(list, key) {
  const wanted = normalizeRef(key);
  if (!wanted) return false;
  return keysIn(list).has(wanted);
}

function isAllowedProvider(row, providers) {
  if (!Array.isArray(providers) || providers.length === 0) return true;
  const slug = String(row.provider).toLowerCase();
  return providers.some((p) => {
    const wanted = String(p == null ? '' : p).trim().toLowerCase();
    return wanted && (wanted === slug || wanted === String(row.providerID ?? '').toLowerCase());
  });
}

function providerState(availability, row) {
  const providers = availability && availability.providers;
  if (!providers) return {};
  const key = String(row.provider).toLowerCase();
  const state = Object.prototype.hasOwnProperty.call(providers, key)
    ? providers[key]
    : Object.prototype.hasOwnProperty.call(providers, row.providerID)
      ? providers[row.providerID]
      : undefined;
  if (state === undefined || state === true) return {};
  if (state === false) return { unavailable: true };
  if (state && typeof state === 'object') return state;
  return {};
}

function latched(availability, row) {
  const key = refKey(row);
  if (!key) return false;
  return hasKey(availability && availability.latched, key);
}

function catalogMiss(availability, row) {
  const key = refKey(row);
  if (!key) return false;
  return hasKey(availability && (availability.catalogMisses || availability.catalog_misses), key);
}

/**
 * Per-model runtime inventory gate. `availability.models` holds the enabled
 * `provider/model` keys from the live `/api/model` inventory (a Set or an
 * array). Unlike `providerState` — which only asks whether a provider has
 * ANY enabled model — this rejects a row that the runtime cannot dispatch,
 * e.g. `opencode/qwen3.8-flash` when only `opencode-go/qwen3.8-flash` is
 * served. Absent inventory (CI/action path, offline plugin) fails open.
 */
function modelPresent(availability, row) {
  const key = refKey(row);
  if (!key) return true;
  if (hasKey(availability && availability.unavailableModels, key)) return false;
  const list = availability && availability.models;
  if (!list) return true;
  return hasKey(list, key);
}

function supportsMedia(row, media) {
  if (!Array.isArray(media) || media.length === 0) return true;
  if (!Array.isArray(row.media_in) || row.media_in.length === 0) return true;
  const have = new Set(row.media_in.map((m) => String(m).toLowerCase()));
  return media.every((m) => have.has(String(m).toLowerCase()));
}

function withinContext(row, contextNeed) {
  if (!(contextNeed > 0)) return true;
  const context = Number(row.context);
  if (!Number.isFinite(context) || context <= 0) return true; // unknown = fail-open
  return context >= contextNeed;
}

function withinBudget(row, maxCost) {
  if (maxCost === null || maxCost === undefined) return true;
  const cost = row.blended_cost;
  if (cost === null || cost === undefined) return true; // unknown = fail-open
  return Number(cost) <= Number(maxCost);
}

function withinSpend(row, state) {
  if (!state || state.budget_remaining === undefined || state.budget_remaining === null) return true;
  const remaining = Number(state.budget_remaining);
  if (!Number.isFinite(remaining)) return true;
  return remaining > 0;
}

// Wire protocols the proxy can serve for a chat/responses dispatch: it
// either relays them or translates them (Rosetta). `decisions` and
// `systemone` need their own native route and are never compatible with a
// proxy chat path; unknown (null) fails open.
const PROXY_PROTOCOLS = new Set(['chat', 'responses', 'messages', 'google']);

function protocolCompatible(want, have) {
  const w = String(want ?? '').trim().toLowerCase();
  const h = String(have ?? '').trim().toLowerCase();
  if (!w || !h) return true;
  if (w === h) return true;
  return PROXY_PROTOCOLS.has(w) && PROXY_PROTOCOLS.has(h);
}

/**
 * Why a candidate row was rejected, in the same order buildChain gates it.
 * Null when the row is usable. Shared with the v2 registry path and the
 * fallback-explanation summary so the printed reason is exactly the gate
 * that excluded the model.
 */
function exclusionReason(row, { availability, providers, maxCost, media, contextNeed, modelTypes, model_types, protocol } = {}) {
  if (!isAllowedProvider(row, providers)) return 'provider not allowed';
  const state = providerState(availability, row);
  if (state.unavailable === true || state.available === false) return 'provider unavailable';
  if (!withinSpend(row, state)) return 'no budget remaining';
  if (!modelPresent(availability, row)) return 'not in runtime inventory';
  if (catalogMiss(availability, row)) return 'catalog-miss';
  if (latched(availability, row)) return 'free quota latched';
  if (!supportsMedia(row, media)) return 'media unsupported';
  if (!withinContext(row, contextNeed)) return 'context too small';
  const wantedTypes = modelTypes !== undefined ? modelTypes : model_types;
  if (wantedTypes !== undefined && wantedTypes !== null) {
    const want = normalizeModelTypes(wantedTypes);
    const have = normalizeModelTypes(row.model_types ?? row.modelTypes);
    if (!want.some((t) => have.includes(t))) return 'model type mismatch';
  }
  const haveProtocol = row.protocol ?? row.wireProtocol ?? null;
  if (protocol && haveProtocol && !protocolCompatible(protocol, haveProtocol)) {
    return `protocol incompatible (${String(haveProtocol).toLowerCase()})`;
  }
  if (!withinBudget(row, maxCost)) {
    return row.blended_cost === null || row.blended_cost === undefined
      ? 'no cost data (maxCost set)'
      : `over maxCost $${maxCost}`;
  }
  return null;
}

/** Ranked models of a task entry, as `{ model, score }` in rank order. */
function rankedModels(entry, tier) {
  if (!entry || typeof entry !== 'object') return [];
  const out = [];
  const seen = new Set();
  const push = (model, score) => {
    const value = String(model == null ? '' : model).trim();
    if (!value) return;
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ model: value, score: typeof score === 'number' ? score : null });
  };
  const ranked = Array.isArray(entry.ranked) ? entry.ranked : [];
  for (const row of ranked) {
    if (tier && tier !== 'abs' && row && !rowMatchesTier(row, tier)) continue;
    push(row && row.model, row && row.score);
  }
  if (out.length > 0) return out;
  // Legacy shape: go_ranked / free_ranked rows (strings `provider/id`).
  const lists = tier === 'free'
    ? ['free_ranked']
    : tier === 'go'
      ? ['go_ranked']
      : ['go_ranked', 'free_ranked'];
  for (const field of lists) {
    const list = Array.isArray(entry[field]) ? entry[field] : [];
    for (const row of list) push(row && row.model, row && row.score);
  }
  if (out.length === 0) {
    push(entry.go, null);
    push(entry.free, null);
  }
  return out;
}

function rowMatchesTier(row, tier) {
  if (!row || typeof row !== 'object') return false;
  if (row.free === undefined && row.class === undefined) return true;
  const isFree = row.free === true || String(row.class).toLowerCase() === 'free';
  return tier === 'free' ? isFree : !isFree;
}

function sortRows(rows) {
  return rows.slice().sort((a, b) => {
    const ca = a.blended_cost;
    const cb = b.blended_cost;
    if (ca === null && cb === null) return 0;
    if (ca === null) return 1;
    if (cb === null) return -1;
    if (ca !== cb) return ca - cb;
    return String(a.provider).localeCompare(String(b.provider));
  });
}

/**
 * Build the ordered chain for a task entry.
 *
 * @param {object} input
 * @param {object} input.entry        task entry from the model config
 * @param {object|Array} input.catalog provider inventory (registry-shaped or flat catalog)
 * @param {object} [input.availability] `{ providers: {slug: bool|{budget_remaining}}, latched: string[]|Set }`
 * @param {'free'|'go'|'auto'|'abs'} [input.mode]
 * @param {'free-first'|'go-first'} [input.preference]
 * @param {string[]} [input.media]    required input modalities
 * @param {number} [input.contextNeed] tokens the turn needs
 * @param {number|null} [input.maxCost] blended $/1M cap
 * @param {string[]|null} [input.providers] provider slugs the caller can reach
 * @returns {Array<object>} chain, best first
 */
function buildChain({
  entry,
  catalog,
  availability,
  mode = 'auto',
  preference = 'free-first',
  media,
  contextNeed = 0,
  maxCost = null,
  providers = null,
  modelTypes = undefined,
  model_types = undefined,
  protocol = undefined,
} = {}) {
  const index = indexCatalog(catalog);
  const tier = mode === 'free' ? 'free' : mode === 'go' ? 'go' : 'abs';
  const seen = new Set();
  const candidates = [];
  for (const ranked of rankedModels(entry, tier)) {
    const rows = sortRows(rowsForModel(index, ranked.model));
    for (const row of rows) {
      if (!row.key || seen.has(row.key)) continue;
      seen.add(row.key);
      const mt = modelTypes !== undefined ? modelTypes : model_types;
      if (exclusionReason(row, { availability, providers, maxCost, media, contextNeed, modelTypes: mt, protocol })) continue;
      candidates.push({
        provider: row.provider,
        model: row.id,
        ref: row.key,
        canonical: row.canonical,
        class: classOf(row),
        cost: row.blended_cost,
        context: row.context,
        media_in: row.media_in,
        protocol: row.protocol ?? null,
        score: ranked.score,
      });
    }
  }

  if (mode === 'abs') {
    return candidates
      .slice()
      .sort((a, b) => {
        const sa = a.score === null ? -Infinity : a.score;
        const sb = b.score === null ? -Infinity : b.score;
        if (sb !== sa) return sb - sa;
        return (a.cost === null ? Infinity : a.cost) - (b.cost === null ? Infinity : b.cost);
      });
  }

  const free = candidates.filter((c) => c.class === 'free');
  const paid = candidates.filter((c) => c.class !== 'free');
  const freeFirst = mode === 'free' ? true : mode === 'go' ? false : preference !== 'go-first';
  return freeFirst ? free.concat(paid) : paid.concat(free);
}

/**
 * Failover step: first chain entry not in `tried` (array of refs or
 * `provider/model` strings). Null when the chain is exhausted.
 */
function nextCandidate(chain, tried) {
  if (!Array.isArray(chain)) return null;
  const done = keysIn(tried);
  for (const row of chain) {
    if (!row) continue;
    const ref = refKey(row.ref != null ? row.ref : `${row.provider}/${row.model}`);
    if (!done.has(ref)) return row;
  }
  return null;
}

/** Tier partition of a chain, for callers that need both sides. */
function partitionTiers(chain) {
  const free = [];
  const paid = [];
  for (const row of Array.isArray(chain) ? chain : []) {
    if (!row) continue;
    (row.class === 'free' ? free : paid).push(row);
  }
  return { free, paid };
}

module.exports = {
  TIER_CLASSES,
  normalizeRef,
  refKey,
  buildChain,
  nextCandidate,
  partitionTiers,
  rankedModels,
  // Shared availability filters, reused by the v2 registry path so both
  // layers reject a candidate for exactly the same reasons.
  isAllowedProvider,
  providerState,
  hasKey,
  keysIn,
  latched,
  modelPresent,
  supportsMedia,
  withinContext,
  withinBudget,
  withinSpend,
  protocolCompatible,
  exclusionReason,
  sortRows,
};
