/* openchamber-modelselect — quota usage builder (ESM, pure).
 *
 * Turns the plugin's local caches into the `usage.read` answer OpenChamber's
 * Usage page renders for the extension's quota provider (`POST /quota` in
 * `./main.js`). No I/O, no network, no clock of its own: `now` is injectable
 * and every input is a parsed object, so the tests drive every state.
 *
 * What it reports:
 * - provider windows: the Go rolling / weekly / monthly meters (a live
 *   refresh wins window by window over the cached snapshot);
 * - one model entry per canonical model in the routing chains, titled
 *   `<model-slug>[<provider siglas>] <usage>` so a model served by several
 *   providers reads as one short line, with the numeric value drawn at the
 *   right by the host. The slug (not the display name) is the identity the
 *   routing and the rest of modelselect use, so the line stays unambiguous.
 *
 * Host contract (verified in the OpenChamber 2.8 bundle): `models` is a flat
 * record with no nesting, the Usage page draws only the FIRST window of each
 * entry, and window titles are plain text (no icons or tooltips). That is why
 * a model gets one entry with one summarized window, and why the provider list
 * is sigla text instead of icons.
 */

import catalogShared from '../../../core/catalog.js';
import freeQuotaShared from '../../../core/free-quota.js';
import probeShared from '../../../core/probe.js';
import registryShared from '../../../core/registry.js';
import { formatCountdown } from './view.js';

const { canonicalModel } = catalogShared;
const { latchEntries, freeQuotaFresh, latchKeyApplies } = freeQuotaShared;
const { parseGoUsageWindows } = probeShared;
const { taskTableV2, modelEntry, variantRows } = registryShared;

// Host caps (QUOTA_PROVIDER_MODELS_MAX / QUOTA_PROVIDER_NAME_MAX).
const MODELS_MAX = 64;
const NAME_MAX = 128;
const WINDOW_NAMES = ['rolling', 'weekly', 'monthly'];
const BLOCKED_STATUSES = new Set(['limited', 'exhausted', 'blocked', 'rate_limited', 'denied']);

// Short provider tags for the bracket. Known ids are spelled the way the
// Usage page users say them; anything else falls back to its first three
// letters, so a new provider still reads.
const PROVIDER_SIGLA = {
  'opencode-go': 'GO',
  opencode: 'ZEN',
  openrouter: 'ORT',
  'vercel-ai-gateway': 'VAI',
  google: 'GGL',
  freemodel: 'FRE',
  anthropic: 'ANT',
  openai: 'OAI',
  deepinfra: 'DPI',
  groq: 'GRQ',
  mistral: 'MIS',
  xai: 'XAI',
  deepseek: 'DSK',
  qwen: 'QWN',
  github: 'GH',
  cloudflare: 'CF',
  ollama: 'OLL'
};

function str(v) {
  return v == null ? '' : String(v).trim();
}

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function pct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, n));
}

function at(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function cut(s, max) {
  const t = str(s);
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}

/** Short provider tag: the curated map, else three letters of the slug. */
function sigla(provider) {
  const slug = str(provider).toLowerCase();
  if (PROVIDER_SIGLA[slug]) return PROVIDER_SIGLA[slug];
  const letters = slug.replace(/[^a-z0-9]/g, '').toUpperCase();
  return letters.slice(0, 3) || '?';
}

/** Engine providers first (Go, then Zen), the rest alphabetically. */
function providerRank(provider) {
  const slug = str(provider).toLowerCase();
  if (slug === 'opencode-go') return 0;
  if (slug === 'opencode') return 1;
  return 2;
}

/** "generic" first (the fallback type), then the table's own order. */
function orderedTaskKeys(table) {
  const keys = Object.keys(table || {});
  const generic = keys.find((k) => k.toLowerCase() === 'generic');
  return generic ? [generic].concat(keys.filter((k) => k !== generic)) : keys;
}

// --- chain models ----------------------------------------------------------

function groupOf(map, list, canonical) {
  const key = canonical || 'model';
  let group = map.get(key);
  if (!group) {
    group = { canonical: key, variants: [], seen: new Set() };
    map.set(key, group);
    list.push(group);
  }
  return group;
}

/** v2 task table + registry: every model the chains name, with its variants. */
function groupsFromV2(configV2, registry, map, list) {
  const table = taskTableV2(configV2);
  if (!table || !registry) return new Set();
  const covered = new Set();
  for (const task of orderedTaskKeys(table)) {
    const entry = table[task];
    if (!isObject(entry)) continue;
    covered.add(task.toLowerCase());
    const ids = Array.isArray(entry.models) && entry.models.length
      ? entry.models
      : [entry.model];
    for (const raw of ids) {
      const id = str(typeof raw === 'string' ? raw : raw && raw.model);
      if (!id) continue;
      const regEntry = modelEntry(registry, id);
      if (!regEntry) continue;
      const canonical = canonicalModel(regEntry.id || id) || id;
      const group = groupOf(map, list, canonical);
      for (const row of variantRows(regEntry)) {
        if (group.seen.has(row.ref)) continue;
        group.seen.add(row.ref);
        group.variants.push({
          provider: row.provider,
          model: row.model,
          ref: row.ref,
          free: row.free === true,
          class: row.class,
          cost: row.cost,
        });
      }
    }
  }
  return covered;
}

/** v1 catalog ranked rows, for tasks the v2 table does not cover (or all of it). */
function groupsFromCatalog(catalogConfig, covered, map, list) {
  const table = (catalogConfig && (catalogConfig['task-types'] || catalogConfig.taskTypes)) || {};
  for (const task of orderedTaskKeys(table)) {
    if (covered.has(task.toLowerCase())) continue;
    const entry = table[task];
    if (!isObject(entry)) continue;
    for (const side of ['go', 'free']) {
      const rows = Array.isArray(entry[side + '_ranked']) ? entry[side + '_ranked'] : [];
      for (const row of rows) {
        const ref = str(row && row.model);
        if (!ref) continue;
        const slash = ref.indexOf('/');
        const provider = slash > 0 ? ref.slice(0, slash) : '—';
        const model = slash > 0 ? ref.slice(slash + 1) : ref;
        const cost = typeof row.blended_cost === 'number' && Number.isFinite(row.blended_cost)
          ? row.blended_cost
          : null;
        const canonical = canonicalModel(ref) || ref;
        const group = groupOf(map, list, canonical);
        if (group.seen.has(ref)) continue;
        group.seen.add(ref);
        group.variants.push({
          provider,
          model,
          ref,
          free: side === 'free' || cost === 0,
          class: side === 'free' || cost === 0 ? 'free' : 'paid',
          cost,
        });
      }
    }
  }
}

/** Ordered model groups from the v2 table (preferred) plus the v1 leftovers. */
function chainGroups({ configV2, registry, catalogConfig }) {
  const map = new Map();
  const list = [];
  try {
    // No legacy v2 file cached: taskTableV2 derives the v2 view from the
    // v1 config's `ranked` lists.
    const covered = groupsFromV2(configV2 || catalogConfig, registry, map, list);
    groupsFromCatalog(catalogConfig, covered, map, list);
  } catch (e) {
    return [];
  }
  return list;
}

// --- usage state -----------------------------------------------------------

/** Normalize the shared parser's windows into Go meters (mirrors the plugin). */
function goMetersFromPayload(data, now) {
  try {
    const windows = parseGoUsageWindows(data);
    if (!windows || !windows.length) return null;
    const out = {};
    let any = false;
    for (const w of windows) {
      if (!w || WINDOW_NAMES.indexOf(w.name) === -1) continue;
      const percent = pct(w.percent);
      out[w.name] = {
        percent,
        limited:
          (typeof w.status === 'string' && BLOCKED_STATUSES.has(w.status)) ||
          (percent !== null && percent >= 100),
        resetsAt: typeof w.resetSec === 'number' && Number.isFinite(w.resetSec)
          ? now + w.resetSec * 1000
          : null,
      };
      if (percent !== null) any = true;
    }
    return any ? out : null;
  } catch (e) {
    return null;
  }
}

/** The Go meter to headline: monthly when it has a number, else the worst one. */
function goWindow(go) {
  if (!isObject(go)) return null;
  const named = (name) => {
    const m = go[name];
    if (!isObject(m)) return null;
    const percent = pct(m.percent);
    if (percent === null) return null;
    return { name, percent, limited: m.limited === true, resetsAt: at(m.resetsAt) };
  };
  const monthly = named('monthly');
  if (monthly) return monthly;
  let worst = null;
  for (const name of WINDOW_NAMES) {
    const w = named(name);
    if (w && (!worst || w.percent > worst.percent)) worst = w;
  }
  return worst;
}

/** The Console budget row for one variant (provider and/or model match). */
function budgetFor(usage, variant) {
  const budgets = usage && Array.isArray(usage.budgets) ? usage.budgets : [];
  for (const b of budgets) {
    if (!isObject(b) || !Array.isArray(b.models)) continue;
    for (const m of b.models) {
      if (!isObject(m)) continue;
      const provider = str(m.providerID).toLowerCase();
      const model = str(m.modelID);
      if (provider && provider !== str(variant.provider).toLowerCase()) continue;
      if (model && model !== variant.model) continue;
      if (!provider && !model) continue;
      const limit = typeof m.limit === 'number' && Number.isFinite(m.limit) && m.limit > 0 ? m.limit : null;
      const spent = typeof m.spent === 'number' && Number.isFinite(m.spent) ? m.spent : null;
      const percent = pct(m.percent) ?? (limit !== null && spent !== null
        ? Math.max(0, Math.min(100, (spent / limit) * 100))
        : null);
      return { id: str(b.id), percent, spent, limit, resetsAt: at(m.resetsAt) };
    }
  }
  return null;
}

/** Freshest applicable latch entry for one variant, or null. */
function latchFor(fresh, variant) {
  for (const entry of fresh) {
    // The legacy global '*' entry has no model and applies to every variant.
    if (!entry.model || latchKeyApplies(entry.key, variant.ref)) return entry;
  }
  return null;
}

/**
 * The compact line for one canonical model: provider siglas plus the single
 * most binding usage state. The numeric percent (when known) goes in the
 * window so the host draws it at the right of the same line.
 */
function groupEntry(group, ctx) {
  const rows = group.variants.map((variant) => {
    const isGo = str(variant.provider).toLowerCase() === 'opencode-go';
    return {
      variant,
      latch: latchFor(ctx.fresh, variant),
      budget: budgetFor(ctx.usage, variant),
      go: isGo ? ctx.go : null,
      unavailable: Boolean(ctx.activeKeys && !ctx.activeKeys.has(variant.ref)),
    };
  });

  const providers = [];
  for (const row of rows) {
    if (providers.indexOf(row.variant.provider) === -1) providers.push(row.variant.provider);
  }
  providers.sort((a, b) => providerRank(a) - providerRank(b) || a.localeCompare(b));
  const tags = providers.map(sigla).join(',');

  const active = rows.filter((row) => !row.unavailable);
  const pool = active.length ? active : rows;
  const latched = pool.filter((row) => row.latch)
    .sort((a, b) => (at(a.latch.until) ?? Infinity) - (at(b.latch.until) ?? Infinity));
  const budgeted = pool.filter((row) => row.budget && row.budget.percent !== null)
    .sort((a, b) => b.budget.percent - a.budget.percent);
  const goRow = pool.find((row) => row.go);

  let label = 'no data';
  let percent = null;
  let reset = null;
  let spend = null;
  if (latched.length) {
    const until = at(latched[0].latch.until);
    label = 'retry ' + (until ? formatCountdown(until - ctx.now) : 'soon');
    percent = 100;
    reset = until;
  } else if (budgeted.length) {
    const budget = budgeted[0].budget;
    label = 'budget';
    percent = budget.percent;
    reset = budget.resetsAt;
    if (budget.spent !== null) spend = { kind: 'spend', spent: budget.spent, limit: budget.limit };
  } else if (goRow) {
    label = goRow.go.name;
    percent = goRow.go.percent;
    reset = goRow.go.resetsAt;
  } else if (!active.length) {
    label = 'unavailable';
  }

  const window = { usedPercent: percent };
  if (reset) window.resetAt = reset;
  if (spend) window.value = spend;
  return {
    key: cut(group.canonical, NAME_MAX),
    title: cut(group.canonical + '[' + (tags || '?') + '] ' + label, NAME_MAX),
    window,
  };
}

// --- answer ----------------------------------------------------------------

/**
 * Build the `usage.read` data object.
 *
 * @param {object} input
 * @param {object|null} input.configV2    `model-config-v2-cache.json` config
 * @param {object|null} input.registry    `model-registry-v2-cache.json` registry
 * @param {object|null} input.catalogConfig v1 catalog config (fallback)
 * @param {object|null} input.usage       `usage-limits.json`
 * @param {object|null} input.latch       `free-quota.json`
 * @param {object|null} input.status      the newest pick's status file
 * @param {Set<string>|null} input.activeKeys runtime inventory keys, null = unknown
 * @param {object|null} input.liveGo      freshly fetched Go meters
 * @param {boolean} input.hasGoKey        a host credential was available
 * @param {number} input.now             epoch ms
 */
export function buildQuotaUsage(input) {
  const opts = isObject(input) ? input : {};
  const now = typeof opts.now === 'number' && Number.isFinite(opts.now) ? opts.now : Date.now();
  const status = isObject(opts.status) ? opts.status : null;
  const usage = isObject(opts.usage) ? opts.usage : null;
  const liveGo = isObject(opts.liveGo) ? opts.liveGo : null;
  // Live windows win one by one: a partial live reading still keeps the
  // cached windows it did not carry.
  const go = {};
  const cachedGo = usage && isObject(usage.go) ? usage.go : null;
  if (cachedGo) {
    for (const name of WINDOW_NAMES) if (isObject(cachedGo[name])) go[name] = cachedGo[name];
  }
  if (liveGo) {
    for (const name of WINDOW_NAMES) if (isObject(liveGo[name])) go[name] = liveGo[name];
  }
  const activeKeys = opts.activeKeys instanceof Set ? opts.activeKeys : null;

  const windows = {};
  let anyWindow = false;
  for (const name of WINDOW_NAMES) {
    const meter = isObject(go[name]) ? go[name] : null;
    const percent = meter ? pct(meter.percent) : null;
    if (!meter || percent === null) continue;
    windows['Go ' + name] = {
      usedPercent: percent,
      resetAt: at(meter.resetsAt),
    };
    anyWindow = true;
  }
  // No snapshot at all: the plugin's last probe is the only Go reading left.
  if (!anyWindow && status && pct(status.goPercent) !== null) {
    windows['Go monthly'] = { usedPercent: pct(status.goPercent), resetAt: null };
    anyWindow = true;
  }

  let fresh = [];
  try {
    fresh = latchEntries(opts.latch || {}).filter((entry) => freeQuotaFresh(entry, now));
  } catch (e) {
    fresh = [];
  }

  const goValue = goWindow(go) || (status && pct(status.goPercent) !== null
    ? { name: 'monthly', percent: pct(status.goPercent), limited: status.goLimited === true, resetsAt: null }
    : null);

  const entries = chainGroups(opts).map((group) => groupEntry(group, {
    now,
    fresh,
    usage,
    go: goValue,
    activeKeys,
  }));
  const kept = entries.slice(0, MODELS_MAX);

  const models = {};
  for (const entry of kept) models[entry.key] = { windows: { [entry.title]: entry.window } };

  const configured = Boolean(opts.hasGoKey) || anyWindow ||
    kept.some((entry) => entry.window.usedPercent !== null);
  const data = {
    ok: true,
    configured,
    planLabel: 'Go quota + chain models',
    usage: { windows, models },
  };
  if (!configured) data.error = 'No OpenCode key or usage snapshot yet.';
  return data;
}

/** Fresh Go meters from a raw Zen/Go usage payload (used by the live refresh). */
export function goMetersFromUsage(data, now) {
  const atMs = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  return goMetersFromPayload(data, atMs);
}

export { MODELS_MAX, NAME_MAX, sigla };
