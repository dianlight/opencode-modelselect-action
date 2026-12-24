'use strict';

/**
 * Provider catalog — shared pure decision core (no dependencies).
 *
 * Vendored into `github-action/src/shared/core/` and
 * `plugin/src/shared/core/` by `scripts/build-core.js`; edit `core/`,
 * never the vendored copies.
 *
 * The inventory is published by `scripts/opencode_maintenance.py` as
 * `data/model-registry-v2.json` (grouped variants; flattened here) and is
 * deliberately key-agnostic: it
 * carries WHAT a model is and WHAT it costs, never whether the caller may
 * use it (enabled/credit/budget stay runtime concerns).
 *
 * One row per `(provider, model)`:
 *   { provider, id, canonical, name?, class?, free?,
 *     input_cost, output_cost, blended_cost, context, media_in, media_out }
 * Flat legacy catalog rows are accepted as-is.
 *
 * `provider` is a stable slug (the OpenCode provider id for the two engine
 * providers, the vendor slug — the live catalog's `canonical` field — for
 * console connections), so a catalog row joins the live inventory of any
 * account without committing baseURLs, headers, connection ids or org ids.
 */

// Tier/config suffixes that do not change the underlying model (mirrors
// `_canonical_model_base` in scripts/opencode_maintenance.py).
const VARIANT_SUFFIXES = ['contributor', 'unlimited', 'free'];
const EFFORT_SUFFIXES = [
  'max-effort',
  'high-effort',
  'medium-effort',
  'low-effort',
  'xhigh',
  'high',
  'medium',
  'low',
  'max',
];
const NX_SUFFIX_RE = /-(\d+)x$/;
const DATE_SUFFIX_RES = [/-(\d{4}-\d{2}-\d{2})$/, /-(\d{8})$/];

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// Canonical model types. A model with no/unknown metadata defaults to text.
const MODEL_TYPES = ['text', 'vision', 'reasoning', 'tts', 'speech', 'embedding', 'music', 'decision', 'router', 'tool-call', 'image', 'video', 'transcription'];
const MODEL_TYPE_SET = new Set(MODEL_TYPES);

/**
 * Normalize a model_types value into a deduped, lower-cased array of known
 * types. Missing, empty or entirely-unknown input collapses to ['text'] so
 * legacy catalogs (which carry no type metadata) keep behaving as text models.
 */
function normalizeModelTypes(value) {
  const raw = Array.isArray(value) ? value : (value == null ? [] : [value]);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const t = String(item == null ? '' : item).trim().toLowerCase();
    if (!t || !MODEL_TYPE_SET.has(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.length ? out : ['text'];
}

/** Lowercase, drop the provider prefix, turn version dots into dashes. */
function bareModelName(value) {
  let name = String(value == null ? '' : value).trim().toLowerCase();
  if (name.includes('/') && !name.startsWith('http')) name = name.slice(name.lastIndexOf('/') + 1);
  return name.replace(/\./g, '-');
}

/**
 * Reduce a model id to the identity shared by every provider that serves
 * it: `opencode/muse-spark-1.3-contributor-free`, `muse-spark-1.3-xhigh`,
 * `openrouter/gemini-4-argon:free` and `anthropic/claude-opus-4.6` all
 * collapse to a stable base. Tier/effort suffixes are stripped with either
 * a `-` or `:` separator so provider aliases like `provider/modello:free`
 * join the same canonical as `opencode/modello-free`.
 */
function canonicalModel(value) {
  let name = bareModelName(value);
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of VARIANT_SUFFIXES.concat(EFFORT_SUFFIXES)) {
      for (const sep of ["-", ":"]) {
        const token = `${sep}${suffix}`;
        if (name.endsWith(token) && name.length > token.length) {
          name = name.slice(0, -token.length);
          changed = true;
          break;
        }
      }
      if (changed) continue;
    }
    if (changed) continue;
    const nx = NX_SUFFIX_RE.exec(name);
    if (nx && name.slice(0, nx.index)) {
      name = name.slice(0, nx.index);
      changed = true;
      continue;
    }
    for (const rx of DATE_SUFFIX_RES) {
      if (rx.test(name)) {
        name = name.replace(rx, '');
        changed = true;
        break;
      }
    }
  }
  return name;
}

/** Provider slug of a catalog row (or live inventory entry). */
function providerSlug(row) {
  if (!isObject(row)) return '';
  const provider = String(row.provider == null ? '' : row.provider).trim().toLowerCase();
  if (provider) return provider;
  const canonical = String(row.canonical == null ? '' : row.canonical).trim().toLowerCase();
  if (canonical) return canonical;
  return String(row.providerID ?? '').trim().toLowerCase();
}

/** Stable `provider/id` key for latch files and log lines. */
function rowKey(row) {
  if (!isObject(row)) return '';
  const provider = String(row.provider ?? row.providerID ?? '').trim().toLowerCase();
  const id = String(row.id ?? row.modelID ?? '').trim();
  return provider && id ? `${provider}/${id}` : '';
}

function knownCost(value) {
  const n = Number(value);
  return value !== null && value !== undefined && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Cost class of a row:
 *   free     — zero blended cost (any provider, including Go free tiers)
 *   go-plan  — paid model served by the Go subscription
 *   zen-paid — paid model billed to the Zen balance
 *   external — any other provider
 */
function classOf(row) {
  if (!isObject(row)) return 'external';
  if (row.free === true) return 'free';
  const cost = knownCost(row.blended_cost);
  if (cost === 0) return 'free';
  const provider = String(row.provider ?? row.providerID ?? '').trim().toLowerCase();
  if (provider === 'opencode-go') return 'go-plan';
  if (provider === 'opencode') return 'zen-paid';
  return 'external';
}

/**
 * Flatten registry-shaped inventory (`models` as a canonical-id map whose
 * entries carry `variants`) into flat catalog rows, one per variant. The
 * registry (`data/model-registry-v2.json`) is the sole published inventory;
 * catalog consumers keep working on the flattened view. A variant row is
 * recognised by its `variants` array (bare registry model arrays included).
 */
function flattenInventoryRows(rows) {
  const out = [];
  for (const row of rows) {
    if (!isObject(row)) continue;
    if (!Array.isArray(row.variants)) {
      out.push(row);
      continue;
    }
    const canonical = String(row.canonical ?? row.id ?? row.model ?? '').trim();
    for (const variant of row.variants) {
      if (!isObject(variant)) continue;
      out.push({
        provider: variant.provider,
        id: variant.model ?? variant.id,
        canonical: variant.canonical ?? canonical,
        name: variant.name ?? row.name ?? variant.model ?? variant.id,
        free: variant.free,
        input_cost: variant.input_cost,
        output_cost: variant.output_cost,
        blended_cost: variant.cost ?? variant.blended_cost,
        context: variant.context,
        media_in: variant.media_in,
        media_out: variant.media_out ?? null,
        output: variant.output,
        monthly_usage: variant.monthly_usage,
        score: variant.score ?? row.score,
        model_types: normalizeModelTypes(variant.model_types ?? variant.modelTypes ?? row.model_types ?? row.modelTypes),
        modelTypes: normalizeModelTypes(variant.model_types ?? variant.modelTypes ?? row.model_types ?? row.modelTypes),
      });
    }
  }
  return out;
}

/** Catalog rows, accepting the catalog file shape, the registry shape, and bare arrays. */
function catalogRows(catalog) {
  if (Array.isArray(catalog)) return flattenInventoryRows(catalog.filter(isObject));
  if (!isObject(catalog)) return [];
  if (Array.isArray(catalog.models)) return flattenInventoryRows(catalog.models.filter(isObject));
  if (isObject(catalog.models)) {
    const rows = [];
    for (const [key, entry] of Object.entries(catalog.models)) {
      if (!isObject(entry)) continue;
      rows.push({ ...entry, canonical: entry.canonical ?? entry.id ?? key });
    }
    return flattenInventoryRows(rows);
  }
  return [];
}

/**
 * Index the catalog by canonical model id.
 * Rows are normalized (provider slug, canonical, class, numeric costs)
 * so consumers never re-derive them.
 */
function indexCatalog(catalog) {
  const index = new Map();
  for (const row of catalogRows(catalog)) {
    const id = String(row.id ?? row.modelID ?? '').trim();
    const provider = providerSlug(row);
    if (!id || !provider) continue;
    const canonical = canonicalModel(row.canonical || id);
    const normalized = {
      provider,
      id,
      canonical,
      name: row.name ?? id,
      input_cost: knownCost(row.input_cost),
      output_cost: knownCost(row.output_cost),
      blended_cost: knownCost(row.blended_cost),
      context: knownCost(row.context),
      output: knownCost(row.output),
      media_in: Array.isArray(row.media_in) ? row.media_in.slice() : null,
      media_out: Array.isArray(row.media_out) ? row.media_out.slice() : null,
      monthly_usage: isObject(row.monthly_usage) ? { ...row.monthly_usage } : null,
      score: knownCost(row.score),
      model_types: normalizeModelTypes(row.model_types ?? row.modelTypes),
      modelTypes: normalizeModelTypes(row.model_types ?? row.modelTypes),
    };
    normalized.class = classOf(normalized);
    normalized.free = normalized.class === 'free';
    normalized.key = rowKey(normalized);
    if (!index.has(canonical)) index.set(canonical, []);
    index.get(canonical).push(normalized);
  }
  return index;
}

// Suffix-match buckets are precomputed per indexed catalog so rowsForModel
// avoids an O(n) scan of every canonical key on each call. Keyed by the index
// object in a WeakMap so entries (and the index) can be GC'd; recomputed when
// the key set changes size (in-place mutation safe).
const ROWS_FOR_MODEL_BUCKETS = new WeakMap();

function computeRowsForModelBuckets(index) {
  const keyOrder = [...index.keys()];
  const keyPos = new Map();
  const endingIn = new Map();
  keyOrder.forEach((key, pos) => {
    keyPos.set(key, pos);
    for (let i = 0; i < key.length; i++) {
      if (key.charAt(i) === '-') {
        const tail = key.slice(i + 1);
        if (!endingIn.has(tail)) endingIn.set(tail, []);
        endingIn.get(tail).push(key);
      }
    }
  });
  return { size: index.size, keyOrder, keyPos, endingIn };
}

function rowsForModelBuckets(index) {
  if (!index || !index.size) return null;
  const cached = ROWS_FOR_MODEL_BUCKETS.get(index);
  if (cached && cached.size === index.size) return cached;
  const built = computeRowsForModelBuckets(index);
  ROWS_FOR_MODEL_BUCKETS.set(index, built);
  return built;
}

/** All rows for one model reference (`provider/id` or a bare id). */
function rowsForModel(index, model) {
  if (!index || !index.size) return [];
  const raw = String(model == null ? '' : model).trim();
  if (!raw) return [];
  const direct = index.get(raw.toLowerCase());
  if (direct) return direct;
  const canonical = canonicalModel(raw);
  if (!canonical) return [];
  if (index.has(canonical)) return index.get(canonical);
  const info = rowsForModelBuckets(index);
  if (!info) return [];
  const matchSet = new Set();
  const endingKeys = info.endingIn.get(canonical);
  if (endingKeys) for (const k of endingKeys) matchSet.add(k);
  for (let i = 0; i < canonical.length; i++) {
    if (canonical.charAt(i) === '-') {
      const key = canonical.slice(i + 1);
      if (index.has(key)) matchSet.add(key);
    }
  }
  const ordered = [...matchSet].sort((a, b) => info.keyPos.get(a) - info.keyPos.get(b));
  const out = [];
  for (const key of ordered) {
    const rows = index.get(key);
    if (rows) out.push(...rows);
  }
  return out;
}

/**
 * Effective context/output limit for a model ref that may name a routing
 * alias. Since OpenChamber 2.9.0 the host context meter reads the effective
 * model behind a routing alias; the plugin must mirror that so its own
 * context/completion-limit decisions (budget gates, status) never read the
 * alias's own limit as the effective one.
 *
 * Resolution precedence for the concrete model behind the alias:
 *   1. gateway model list values (`gateway` rows, matched on the concrete
 *      model) — the gateway is where a live deployment answers from, reading
 *      `context_length` and `max_completion_tokens` as well as `limit`/flat
 *      context/output boxes,
 *   2. the local provider catalog (`index` + `rowsForModel` — alias-aware
 *      via canonicalization, so `provider/modello:free` resolves to the
 *      concrete model it aliases),
 *   3. the documented fallback when both are absent (null = fail open).
 *
 * @returns {{context: number|null, output: number|null, source: 'gateway'|'catalog'|'fallback'|null}}
 *   `context`/`output` are token numbers or null (unknown); `source` names
 *   the layer that answered (null when nothing did).
 */
function effectiveLimit({ index, model, gateway = null, fallbackContext = null, fallbackOutput = null } = {}) {
  const limitOf = (row) => {
    if (!row || typeof row !== 'object') return { context: null, output: null };
    const box = row.limit && typeof row.limit === 'object' ? row.limit : {};
    const ctx = Number(box.context ?? row.context ?? row.context_length);
    const out = Number(box.output ?? row.output ?? row.max_completion_tokens);
    return {
      context: Number.isFinite(ctx) && ctx > 0 ? ctx : null,
      output: Number.isFinite(out) && out > 0 ? out : null,
    };
  };
  const firstHit = (rows, source) => {
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
    for (const row of list) {
      const hit = limitOf(row);
      if (hit.context !== null || hit.output !== null) return { ...hit, source };
    }
    return { context: null, output: null, source: null };
  };
  const bare = String(model ?? '').split('/').pop() || String(model ?? '');
  const bareNorm = bareModelName(bare);
  const targetCanon = canonicalModel(bare);
  const gatewayRows = Array.isArray(gateway) ? gateway.filter((r) => r && typeof r === 'object') : [];
  // A named model only takes a gateway row that resolves to it: borrowing
  // another model's window is exactly the alias bug this precedence fixes.
  // The loose first row answers only when the ref is too vague to match.
  let gatewayHit = { context: null, output: null, source: null };
  if (targetCanon || bareNorm) {
    const narrowed = gatewayRows.filter((row) => {
      const rowCanon = canonicalModel(String(row.model ?? row.id ?? ''));
      const rowBare = bareModelName(String(row.model ?? row.id ?? ''));
      const onCanon = Boolean(targetCanon) && Boolean(rowCanon) && rowCanon === targetCanon;
      const onBare = Boolean(bareNorm) && Boolean(rowBare) && rowBare === bareNorm;
      return onCanon || onBare;
    });
    gatewayHit = firstHit(narrowed, 'gateway');
  } else {
    gatewayHit = firstHit(gatewayRows, 'gateway');
  }
  if (gatewayHit.source) return gatewayHit;
  const catalogHit = firstHit(rowsForModel(index, String(model ?? '')), 'catalog');
  if (catalogHit.source) return catalogHit;
  if (fallbackContext !== null || fallbackOutput !== null) {
    return { context: fallbackContext, output: fallbackOutput, source: 'fallback' };
  }
  return { context: null, output: null, source: null };
}


module.exports = {
  bareModelName,
  canonicalModel,
  providerSlug,
  rowKey,
  classOf,
  catalogRows,
  flattenInventoryRows,
  indexCatalog,
  rowsForModel,
  effectiveLimit,
  normalizeModelTypes,
  MODEL_TYPES,
};
