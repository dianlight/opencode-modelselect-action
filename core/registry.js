'use strict';

/**
 * Provider-model v2 — shared pure decision core (no dependencies).
 *
 * Vendored into `github-action/src/shared/core/` and
 * `plugin/src/shared/core/` by `scripts/build-core.js`; edit `core/`,
 * never the vendored copies.
 *
 * v2 splits what v1 kept in one task entry: a task names canonical model
 * ids (derived from the v1 entry's `ranked` list when no legacy
 * `task-types-v2` table is present) and the model registry
 * (`data/model-registry-v2.json`, the sole inventory) lists every place
 * that model is served:
 *
 *   models: {
 *     "<canonical id>": {
 *       id, name?, score?,
 *       variants: [{ provider, model, free, cost,
 *                    input_cost?, output_cost?, context?, media_in? }]
 *     }
 *   }
 *
 * Resolution order (design D4/D5):
 *   - free-first / go-first is applied HERE, at selection time, by
 *     partitioning the variants into the free and paid groups;
 *   - inside a group: score desc, cost asc (unknown cost last);
 *   - on equal cost and score the engine provider (opencode / opencode-go)
 *     wins over an external provider;
 *   - a variant must pass the same availability filters as the v1 chain
 *     (provider allowed/reachable, present in the live inventory when known,
 *     not latched, spend left, media, context, max cost).
 *
 * Readers prefer v2 and fall back to v1: an empty result means the caller
 * runs the v1 path unchanged.
 */

const { classOf, canonicalModel, providerSlug, normalizeModelTypes } = require('./catalog');
const { exclusionReason } = require('./chain');

const V2_SCHEMA_VERSION = 2;
const ENGINE_PROVIDERS = new Set(['opencode', 'opencode-go']);

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function str(v) {
  return v == null ? '' : String(v).trim();
}

function knownCost(value) {
  const n = Number(value);
  return value !== null && value !== undefined && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * v2 task table, accepting the underscore alias. When the config carries
 * no `task-types-v2` table (the published v1 config is the sole task
 * contract), the table is derived from the v1 entries: each entry's
 * provider-agnostic `ranked` list is exactly the v2 `models` order, its
 * first row is `model`/`score`, and `think` rides along. Callers may pass
 * either the legacy v2 config object or the v1 model config.
 */
function taskTableV2(config) {
  if (!isObject(config)) return null;
  const table = config['task-types-v2'] ?? config.task_types_v2;
  if (isObject(table)) return table;
  const v1 = config['task-types'] ?? config.task_types;
  if (!isObject(v1)) return null;
  const derived = {};
  for (const [key, entry] of Object.entries(v1)) {
    if (!isObject(entry) || !Array.isArray(entry.ranked) || entry.ranked.length === 0) continue;
    const models = entry.ranked
      .map((row) => str(row && (typeof row === 'string' ? row : row.model)))
      .filter(Boolean);
    if (models.length === 0) continue;
    const first = entry.ranked[0];
    derived[key] = {
      models,
      model: models[0],
      score: first && typeof first === 'object' && typeof first.score === 'number' ? first.score : null,
      think: entry.think ?? null,
      model_types: entry.model_types ?? entry.modelTypes ?? entry.model_type ?? entry.modelType,
      modelTypes: entry.model_types ?? entry.modelTypes ?? entry.model_type ?? entry.modelType,
    };
  }
  return Object.keys(derived).length ? derived : null;
}

/**
 * The v2 entry for one task type, matched case-insensitively like the v1
 * lookup. Null when the config carries no v2 entry for it.
 */
function taskEntryV2(config, taskType) {
  const table = taskTableV2(config);
  if (!table) return null;
  const wanted = str(taskType).toLowerCase();
  const key = Object.keys(table).find((k) => String(k).toLowerCase() === wanted);
  if (!key) return null;
  const entry = table[key];
  if (!isObject(entry)) return null;
  // v2 may carry a single `model` (legacy) or a `models` list (top-N).
  // Normalise to an array so callers can aggregate variants from all of them.
  const modelsRaw = Array.isArray(entry.models) ? entry.models : null;
  const models = modelsRaw
    ? modelsRaw.map((m) => str(m && (typeof m === 'string' ? m : m.model))).filter(Boolean)
    : [];
  const model = str(entry.model) || (models.length ? models[0] : '');
  if (!model && models.length === 0) return null;
  if (models.length === 0 && model) models.push(model);
  const rawTypes = entry.model_types ?? entry.modelTypes ?? entry.model_type ?? entry.modelType;
  const declaredTypes = rawTypes === undefined || rawTypes === null
    ? undefined
    : normalizeModelTypes(rawTypes);
  return { key, entry, model, models, model_types: declaredTypes, modelTypes: declaredTypes };
}

/**
 * The model map of a registry, accepting the file shape or a bare map.
 * A bare array of flat catalog rows (no `variants`) is grouped by
 * canonical id into registry entries, so the retired flat provider
 * catalog shape keeps resolving as a registry.
 */
function registryModels(registry) {
  if (!isObject(registry)) return {};
  if (Array.isArray(registry.models)) {
    const out = {};
    for (const model of registry.models) {
      if (!isObject(model)) continue;
      if (Array.isArray(model.variants)) {
        const id = str(model.id ?? model.model);
        if (id) out[id] = model;
        continue;
      }
      const provider = providerSlug(model);
      const modelId = str(model.id ?? model.model);
      if (!provider || !modelId) continue;
      const key = str(model.canonical) || canonicalModel(modelId);
      if (!key) continue;
      if (!out[key]) {
        out[key] = {
          id: key,
          name: model.name ?? modelId,
          score: typeof model.score === 'number' ? model.score : undefined,
          variants: [],
        };
      }
      out[key].variants.push({
        provider,
        model: modelId,
        free: model.free === true,
        cost: model.cost ?? model.blended_cost,
        input_cost: model.input_cost,
        output_cost: model.output_cost,
        context: model.context,
        media_in: model.media_in,
        output: model.output,
        monthly_usage: model.monthly_usage,
        score: model.score,
        protocol: model.protocol ?? model.wireProtocol ?? null,
        model_types: model.model_types ?? model.modelTypes,
        modelTypes: model.model_types ?? model.modelTypes,
      });
    }
    return out;
  }
  if (isObject(registry.models)) return registry.models;
  return {};
}

/**
 * Registry entry for a model id: exact key first, then a case-insensitive
 * key, then a canonical match (a task may name either the canonical id or
 * the provider-qualified spelling).
 */
function modelEntry(registry, modelId) {
  const models = registryModels(registry);
  const raw = str(modelId);
  if (!raw) return null;
  if (isObject(models[raw])) return models[raw];
  const lower = raw.toLowerCase();
  for (const [key, value] of Object.entries(models)) {
    if (String(key).toLowerCase() === lower && isObject(value)) return value;
  }
  const canonical = canonicalModel(raw);
  if (!canonical) return null;
  for (const [key, value] of Object.entries(models)) {
    if (!isObject(value)) continue;
    const id = str(value.id ?? key);
    if (canonicalModel(id) === canonical) return value;
  }
  return null;
}

/**
 * Variant rows of a registry entry, normalised to the same shape the v1
 * chain emits. `entry.score` is inherited by every variant (a variant is
 * the same model served elsewhere, so the model score is identical).
 */
function variantRows(entry) {
  if (!isObject(entry)) return [];
  const baseScore = typeof entry.score === 'number' && Number.isFinite(entry.score) ? entry.score : null;
  const out = [];
  const seen = new Set();
  for (const variant of Array.isArray(entry.variants) ? entry.variants : []) {
    if (!isObject(variant)) continue;
    const provider = providerSlug(variant);
    const model = str(variant.model ?? variant.id);
    if (!provider || !model) continue;
    const key = `${provider}/${model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cost = knownCost(variant.cost ?? variant.blended_cost);
    const score = typeof variant.score === 'number' && Number.isFinite(variant.score)
      ? variant.score
      : baseScore;
    const normalized = {
      provider,
      model,
      id: model,
      canonical: canonicalModel(variant.canonical ?? entry.id ?? model),
      name: variant.name ?? entry.name ?? model,
      free: variant.free === true || cost === 0,
      cost,
      blended_cost: cost,
      input_cost: knownCost(variant.input_cost),
      output_cost: knownCost(variant.output_cost),
      context: knownCost(variant.context),
      output: knownCost(variant.output),
      monthly_usage: isObject(variant.monthly_usage) ? { ...variant.monthly_usage } : null,
      media_in: Array.isArray(variant.media_in) ? variant.media_in.slice() : null,
      score,
      key,
      ref: key,
      protocol: variant.protocol ?? variant.wireProtocol ?? entry.protocol ?? null,
      model_types: normalizeModelTypes(variant.model_types ?? variant.modelTypes ?? entry.model_types ?? entry.modelTypes),
      modelTypes: normalizeModelTypes(variant.model_types ?? variant.modelTypes ?? entry.model_types ?? entry.modelTypes),
    };
    normalized.class = classOf(normalized);
    normalized.free = normalized.class === 'free';
    out.push(normalized);
  }
  return out;
}

function engineRank(row) {
  return ENGINE_PROVIDERS.has(providerSlug(row)) ? 0 : 1;
}

/**
 * Ordering inside one preference group: score desc, cost asc, engine
 * provider before external, then provider/model for determinism.
 */
function compareVariants(a, b) {
  const sa = a.score === null ? -Infinity : a.score;
  const sb = b.score === null ? -Infinity : b.score;
  if (sb !== sa) return sb - sa;
  const ca = a.cost === null ? Infinity : a.cost;
  const cb = b.cost === null ? Infinity : b.cost;
  if (ca !== cb) return ca - cb;
  const ea = engineRank(a);
  const eb = engineRank(b);
  if (ea !== eb) return ea - eb;
  const pa = String(a.provider).localeCompare(String(b.provider));
  if (pa !== 0) return pa;
  return String(a.model).localeCompare(String(b.model));
}

/**
 * Order variants by the runtime preference. `tier` pins the leading group
 * (`free` / `go`); otherwise the `preference` decides. `abs` keeps the
 * preference partition too — unlike v1, the v2 layer never bakes the tier
 * into the data, it is chosen at selection time.
 */
function rankVariants(rows, { preference = 'free-first', tier = null } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(isObject);
  const freeFirst = tier === 'free' ? true : tier === 'go' ? false : preference !== 'go-first';
  const free = list.filter((r) => r.free === true || r.class === 'free').sort(compareVariants);
  const paid = list.filter((r) => !(r.free === true || r.class === 'free')).sort(compareVariants);
  return freeFirst ? free.concat(paid) : paid.concat(free);
}

/**
 * Variants of every model the task names, deduped by provider/model.
 * Shared by the chain builder and the fallback explanation so both look
 * at exactly the same pool of candidates.
 */
function poolVariants(taskEntry, registry, modelTypes) {
  if (!isObject(taskEntry)) return [];
  const models = Array.isArray(taskEntry.models) && taskEntry.models.length
    ? taskEntry.models.map((m) => str(m && (typeof m === 'string' ? m : m.model))).filter(Boolean)
    : [str(taskEntry.model ?? taskEntry.id)].filter(Boolean);
  const rawWanted = modelTypes !== undefined && modelTypes !== null
    ? modelTypes
    : (taskEntry.model_types ?? taskEntry.modelTypes ?? taskEntry.entry?.model_types ?? taskEntry.entry?.modelTypes);
  const wanted = (rawWanted === undefined || rawWanted === null)
    ? null
    : normalizeModelTypes(rawWanted);
  const seenKeys = new Set();
  const pooled = [];
  for (const model of models) {
    const entry = modelEntry(registry, model);
    if (!entry) continue;
    for (const row of variantRows(entry)) {
      if (seenKeys.has(row.key)) continue;
      if (wanted) {
        const have = normalizeModelTypes(row.model_types ?? row.modelTypes);
        if (!wanted.some((t) => have.map((x) => x.toLowerCase()).includes(t.toLowerCase()))) continue;
      }
      seenKeys.add(row.key);
      pooled.push(row);
    }
  }
  return pooled;
}

function candidateFrom(row) {
  return {
    provider: row.provider,
    model: row.model,
    ref: row.ref,
    canonical: row.canonical,
    class: row.class,
    cost: row.cost,
    context: row.context,
    media_in: row.media_in,
    protocol: row.protocol ?? null,
    score: row.score,
  };
}

/**
 * Build the ordered v2 candidate chain for a task entry + registry.
 *
 * @param {object} input
 * @param {object} input.taskEntry     v2 task entry (`{ model, ... }`)
 * @param {object} input.registry      `data/model-registry-v2.json`
 * @param {object} [input.availability] `{ providers, latched }` (as core/chain.js)
 * @param {'free-first'|'go-first'} [input.preference]
 * @param {'free'|'go'|null} [input.tier] pinned tier, when the caller has one
 * @param {string[]} [input.media]
 * @param {number} [input.contextNeed]
 * @param {number|null} [input.maxCost]
 * @param {string[]|null} [input.providers] provider slugs the caller can reach
 * @returns {Array<object>} chain, best first (empty = no v2 answer)
 */
function buildV2Chain({
  taskEntry,
  registry,
  availability,
  preference = 'free-first',
  tier = null,
  media,
  contextNeed = 0,
  maxCost = null,
  providers = null,
  modelTypes = undefined,
  model_types = undefined,
  protocol = undefined,
} = {}) {
  const pooled = poolVariants(taskEntry, registry, modelTypes !== undefined ? modelTypes : model_types);
  if (pooled.length === 0) return [];
  const candidates = [];
  for (const row of pooled) {
    if (exclusionReason(row, { availability, providers, maxCost, media, contextNeed, protocol })) continue;
    candidates.push(candidateFrom(row));
  }
  return rankVariants(candidates, { preference, tier });
}

/**
 * Rejected variants with the gate that excluded each one. Used only when
 * the chain is empty, to explain to the user why no model could be picked.
 * The reasons come from the same `exclusionReason` the chain builder uses.
 */
function excludedVariants({
  taskEntry,
  registry,
  availability,
  preference = 'free-first',
  tier = null,
  media,
  contextNeed = 0,
  maxCost = null,
  providers = null,
  modelTypes = undefined,
  model_types = undefined,
  protocol = undefined,
} = {}) {
  const pooled = poolVariants(taskEntry, registry, modelTypes !== undefined ? modelTypes : model_types);
  if (pooled.length === 0) return [];
  const ranked = rankVariants(pooled.map(candidateFrom), { preference, tier });
  const byRef = new Map(pooled.map((row) => [row.ref, row]));
  const out = [];
  for (const candidate of ranked) {
    const row = byRef.get(candidate.ref);
    const reason = row && exclusionReason(row, { availability, providers, maxCost, media, contextNeed, protocol });
    if (reason) out.push({ ref: candidate.ref, reason });
  }
  return out;
}

module.exports = {
  V2_SCHEMA_VERSION,
  taskTableV2,
  taskEntryV2,
  registryModels,
  modelEntry,
  variantRows,
  poolVariants,
  compareVariants,
  rankVariants,
  buildV2Chain,
  excludedVariants,
};
