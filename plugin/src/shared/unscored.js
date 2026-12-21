'use strict';

const { endpointFor, endpointRoutable, modelSupportsMedia, splitModelRef } = require('./select');
const { canonicalModel } = require('./core/catalog');

const CHAT_ENDPOINTS = new Set(['chat', 'messages', 'responses', 'google']);

function toArray(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  if (v instanceof Set) return [...v];
  return [v];
}

function availabilityHas(avail, ref) {
  if (avail == null) return false;
  if (avail instanceof Set) return avail.has(ref);
  if (Array.isArray(avail)) return avail.includes(ref);
  if (typeof avail === 'object') {
    if (Object.prototype.hasOwnProperty.call(avail, ref)) return !!avail[ref];
    // support {refs: [...]}? no
  }
  return false;
}

function variantCost(registry, ref) {
  if (!registry) return null;
  const canon = canonicalModel(ref);
  const models = registry.models || registry;
  const entry = models && models[canon];
  if (!entry) return null;
  const variants = Array.isArray(entry.variants) ? entry.variants : [];
  const { providerID, id } = (function () {
    try { return splitModelRef(ref); } catch { return { providerID: null, id: null }; }
  })();
  let v = null;
  if (providerID && id) {
    v = variants.find((x) => String(x.provider).toLowerCase() === String(providerID).toLowerCase() && String(x.model) === String(id));
  }
  if (!v) v = variants[0];
  if (!v) return null;
  const c = v.cost ?? v.blended_cost ?? null;
  const n = Number(c);
  return Number.isFinite(n) ? n : null;
}

function variantScore(registry, ref) {
  if (!registry) return null;
  const canon = canonicalModel(ref);
  const models = registry.models || registry;
  const entry = models && models[canon];
  if (!entry) return null;
  if (typeof entry.score === 'number' && Number.isFinite(entry.score)) return entry.score;
  const variants = Array.isArray(entry.variants) ? entry.variants : [];
  for (const v of variants) {
    if (typeof v.score === 'number' && Number.isFinite(v.score)) return v.score;
  }
  return null;
}

function scoredCanonicalSet(config) {
  const set = new Set();
  const taskTypes = (config && (config['task-types'] || config.task_types)) || {};
  for (const entry of Object.values(taskTypes)) {
    if (!entry || typeof entry !== 'object') continue;
    for (const key of ['ranked', 'go_ranked', 'free_ranked']) {
      const list = entry[key];
      if (!Array.isArray(list)) continue;
      for (const row of list) {
        const m = (row && typeof row === 'object') ? row.model : row;
        if (typeof m === 'string' && m.trim()) set.add(canonicalModel(m));
      }
    }
  }
  return set;
}

function isScoredRef(ref, opts) {
  opts = opts || {};
  const { config, registry } = opts;
  const canon = canonicalModel(ref);
  const variants = [canon, canon + '-free'];
  const scoredSet = scoredCanonicalSet(config);
  for (const c of variants) {
    if (scoredSet.has(c)) return true;
  }
  // registry variant.score
  if (registry) {
    for (const c of variants) {
      const models = registry.models || registry;
      const entry = models && models[c];
      if (entry) {
        if (typeof entry.score === 'number' && Number.isFinite(entry.score)) return true;
        const vs = Array.isArray(entry.variants) ? entry.variants : [];
        if (vs.some((v) => typeof v.score === 'number' && Number.isFinite(v.score))) return true;
      }
    }
  }
  // also check if canonical itself present in registry with score null? no
  return false;
}

function unscoredRoutableModels(opts) {
  opts = opts || {};
  const { config, registry, availability, media, maxCost, capabilitiesFor } = opts;
  const mediaArr = toArray(media);
  const availRefs = toArray(availability);
  const seen = new Set();
  const out = [];
  for (const ref of availRefs) {
    const r = String(ref).trim();
    if (!r) continue;
    if (!availabilityHas(availability, r)) continue;
    if (!endpointRoutable(config, r)) continue;
    const ep = endpointFor(config, r);
    if (!CHAT_ENDPOINTS.has(ep)) continue;
    if (!modelSupportsMedia(r, mediaArr, capabilitiesFor)) continue;
    if (isScoredRef(r, { config, registry })) continue;
    if (maxCost !== null && maxCost !== undefined && maxCost !== '') {
      const c = variantCost(registry, r);
      if (c !== null && c > Number(maxCost)) continue;
    }
    const canon = canonicalModel(r);
    if (seen.has(canon)) continue;
    seen.add(canon);
    let provider = null, model = null;
    try {
      const sp = splitModelRef(r);
      provider = sp.providerID;
      model = sp.id;
    } catch {
      const i = r.indexOf('/');
      provider = i > 0 ? r.slice(0, i) : null;
      model = i > 0 ? r.slice(i + 1) : r;
    }
    let capabilities = null;
    try {
      capabilities = capabilitiesFor ? capabilitiesFor(r) : null;
    } catch {
      capabilities = null;
    }
    out.push({ ref: r, canonical: canon, provider, model, capabilities });
  }
  return out;
}

module.exports = { unscoredRoutableModels, isScoredRef };
