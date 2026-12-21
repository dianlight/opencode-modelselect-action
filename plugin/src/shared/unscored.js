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

function objectKeys(avail) {
  if (avail instanceof Set) return [...avail];
  if (Array.isArray(avail)) return avail;
  if (avail && typeof avail === 'object') {
    const out = [];
    for (const k of Object.keys(avail)) {
      const v = avail[k];
      if (v === false || v === null || v === undefined) continue;
      out.push(k);
    }
    if (out.length === 0 && Object.keys(avail).length > 0) {
      // fall back to all keys if filtering removed everything
      return Object.keys(avail);
    }
    return out;
  }
  return avail == null ? [] : [avail];
}

function normalizeAvailability(avail) {
  if (avail == null) return null;
  if (avail instanceof Set) return [...avail];
  if (Array.isArray(avail)) return avail;
  if (typeof avail === 'object') {
    // object-shaped availability: { providers, latched, models }
    if (avail.models != null) return objectKeys(avail.models);
    // object map { ref: bool }
    return objectKeys(avail);
  }
  return [avail];
}

function availabilityHas(avail, ref) {
  const list = normalizeAvailability(avail);
  if (!list) return false;
  if (list instanceof Set) return list.has(ref);
  if (Array.isArray(list)) return list.includes(ref);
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
  const c = v.cost ?? v.blended_cost;
  if (c === undefined || c === null) return null;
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
        if (typeof m !== 'string' || !m.trim()) continue;
        if (row && typeof row === 'object') {
          if (row.score === null || row.score === undefined) continue;
          if (!Number.isFinite(Number(row.score))) continue;
        }
        set.add(canonicalModel(m));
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
  const availRefs = toArray(normalizeAvailability(availability));
  const seen = new Set();
  const out = [];
  for (const ref of availRefs) {
    const r = String(ref).trim();
    if (!r) continue;
    if (!availabilityHas(availability, r)) continue;
    if (!endpointRoutable(config, r)) continue;
    const ep = endpointFor(config, r);
    if (!CHAT_ENDPOINTS.has(ep)) continue;
    let capabilities = null;
    try { capabilities = capabilitiesFor ? capabilitiesFor(r) : null; } catch { capabilities = null; }
    if (Array.isArray(mediaArr) && mediaArr.length > 0) {
      if (capabilities) {
        const have = new Set((Array.isArray(capabilities) ? capabilities : []).map((c) => String(c).toLowerCase()));
        const ok = mediaArr.every((m) => {
          const k = String(m).toLowerCase();
          if (have.has(k)) return true;
          if (k === 'image' && have.has('vision')) return true;
          return false;
        });
        if (!ok) continue;
      }
    }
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
    out.push({ ref: r, canonical: canon, provider, model, capabilities });
  }
  return out;
}

module.exports = { unscoredRoutableModels, isScoredRef };
