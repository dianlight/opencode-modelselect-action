'use strict';

/**
 * Opencode Modelselect — preselect step for downstream workflows.
 *
 * Inputs (via INPUT_* env vars):
 *   task-type       Task class, matched case-insensitively against the
 *                   `task-types` keys of the central model config.
 *   tier            `go` (paid), `free` or `auto`. Defaults to `auto`
 *                   when a token is available, else `free`.
 *                   `auto` prefers free when reachable and falls back to
 *                   Go (or vice versa with `auto-preference`), polling the
 *                   live usage endpoints until `max-wait-seconds` expires.
 *   opencode-token  Token used only by tier=`auto` to query live usage.
 *                   Also read from OPENCODE_API_KEY when the input is empty.
 *                   Never logged.
 *   auto-preference `free-first` (default) or `go-first`.
 *   max-wait-seconds Max seconds tier=`auto` waits for quota before failing
 *                   (default 0 = fail fast). Polls every `poll-interval-seconds`.
 *   poll-interval-seconds Seconds between usage re-checks (default 60).
 *   usage-url       Go usage endpoint (default
 *                   https://opencode.ai/zen/go/v1/usage).
 *   probe-url       Zen chat endpoint used for the free availability probe
 *                   (default https://opencode.ai/zen/v1/chat/completions).
 *   probe-responses-url
 *                   Zen responses endpoint probed in parallel for free models
 *                   served there (e.g. muse-spark *-free). Defaults to
 *                   probe-url with /chat/completions swapped for /responses.
 *   config-url      Remote URL of the central model config.
 *   config-path     Local path (relative to GITHUB_WORKSPACE) preferred
 *                   over the remote URL when present.
 *   registry-url    Remote URL of the provider-model v2 registry
 *                   (`data/model-registry-v2.json`).
 *   registry-path   Local path of the v2 registry, preferred when present.
 *                   The v2 task entry (`task-types-v2`) + this registry win
 *                   over the v1 task entries; no v2 answer falls back to v1.
 *   fallback-model  Optional escape hatch when the task-type has no entry.
 *   max-cost        Optional budget cap as blended $/1M: an over-budget pick
 *                   is replaced by the best-scoring ranked model within budget.
 *
 * Outputs (via GITHUB_OUTPUT):
 *   model, model-go, model-free, model-cost, config-source, task-type,
 *   tier-selected
 *
 * Fail-closed: exits non-zero when no model can be resolved and no
 * fallback-model was given. No default models exist.
 */

const fs = require('node:fs');
const path = require('node:path');
const { selectWithinBudget } = require('./shared/core/budget');
const { buildChain, exclusionReason, rankedModels } = require('./shared/core/chain');
const { indexCatalog, rowsForModel } = require('./shared/core/catalog');
const { buildV2Chain, taskEntryV2, excludedVariants } = require('./shared/core/registry');
const { parseGoUsageWindows, goWindowsExhausted, classifyFreeProbe } = require('./shared/core/probe');

const FETCH_TIMEOUT_MS = 15000;
const MAX_AUTO_POLL_ITERATIONS = 1000;
const DEFAULT_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const DEFAULT_PROBE_URL = 'https://opencode.ai/zen/v1/chat/completions';
const DEFAULT_PROBE_RESPONSES_URL = 'https://opencode.ai/zen/v1/responses';
// The registry is the sole published inventory; core/catalog.js flattens
// its variants into catalog rows for the v1 chain, and core/registry.js
// resolves variants directly from the same file.
const DEFAULT_REGISTRY_URL =
  'https://raw.githubusercontent.com/dianlight/opencode-modelselect-action/main/data/model-registry-v2.json';
const DEFAULT_PROVIDERS = 'opencode,opencode-go';

// Trusted hosts for outbound requests (config-url, registry-url, usage-url,
// probe-url, probe-responses-url). Extended only via the `allowed-hosts`
// input or MODELSELECT_ALLOWED_HOSTS env var, with a warning.
const DEFAULT_ALLOWED_HOSTS = [
  'raw.githubusercontent.com',
  'opencode.ai',
  'localhost',
  '127.0.0.1',
];

function getInput(name, { required = false, fallback = '' } = {}) {
  const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  const value = (process.env[key] ?? fallback).trim();
  if (required && !value) {
    fail(`Input '${name}' is required but was empty.`);
  }
  return value;
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function warn(message) {
  console.log(`::warning::${message}`);
}

function notice(message) {
  console.log(`::notice::${message}`);
}

// One warning line for the candidates a chain rejected, with the exact gate
// that rejected each one. Mirrors the plugin's chat-visible fallback report.
function warnExcluded(exclusions, label, using = null, limit = 6) {
  const list = Array.isArray(exclusions) ? exclusions.filter((e) => e && e.ref) : [];
  if (list.length === 0) return;
  const shown = list.slice(0, Math.max(1, limit)).map((e) => `${e.ref} (${e.reason || 'unavailable'})`);
  const extra = list.length - shown.length;
  if (extra > 0) shown.push(`+${extra} more`);
  warn(
    `${label} — no usable model — checked ${list.length}: ${shown.join(', ')}` +
      (using ? `; using ${using}` : ''),
  );
}

function excludedV1Candidates({ entry, catalog, tier, providers, maxCost }) {
  if (!entry || !catalog) return [];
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
      const reason = exclusionReason(row, { providers, maxCost });
      if (reason) out.push({ ref: row.key, reason });
    }
  }
  return out;
}

function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([k, v]) => {
    const value = v ?? '';
    // A CR/LF would break the `name=value` line format and could inject
    // extra outputs from a corrupt value — reject it instead.
    if (/[\r\n]/.test(String(k)) || /[\r\n]/.test(String(value))) {
      fail(`Output '${k}' must not contain a newline.`);
    }
    return `${k}=${value}`;
  });
  const target = process.env.GITHUB_OUTPUT;
  if (!target) {
    // Local testing without the Actions runner: print to stdout.
    for (const line of lines) console.log(line);
    return;
  }
  fs.appendFileSync(target, `${lines.join('\n')}\n`, 'utf8');
}

function getAllowedHosts() {
  const input = getInput('allowed-hosts');
  const env = process.env.MODELSELECT_ALLOWED_HOSTS || '';
  const extra = `${input},${env}`
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const extended = extra.filter((h) => !DEFAULT_ALLOWED_HOSTS.includes(h));
  if (extended.length > 0) {
    warn(`Allowed hosts extended beyond defaults: ${extended.join(', ')}`);
  }
  return new Set([...DEFAULT_ALLOWED_HOSTS, ...extra]);
}

function validateUrl(url, label, allowed) {
  if (!url) return;
  let u;
  try {
    u = new URL(url);
  } catch {
    fail(`Invalid ${label} URL: ${url}`);
    return;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    fail(`Disallowed protocol for ${label}: ${u.protocol}`);
    return;
  }
  const host = u.hostname.toLowerCase();
  if (!allowed.has(host)) {
    fail(`Disallowed host for ${label}: ${host}`);
  }
}

function realPathBestEffort(p) {
  if (fs.existsSync(p)) {
    try { return fs.realpathSync(p); } catch { return p; }
  }
  const parent = path.dirname(p);
  if (parent && parent !== p && fs.existsSync(parent)) {
    try { return path.join(fs.realpathSync(parent), path.basename(p)); } catch { return p; }
  }
  return p;
}
function confinePath(workspace, inputPath, label) {
  if (!inputPath) return inputPath;
  const ws = realPathBestEffort(path.resolve(workspace || process.cwd()));
  const raw = String(inputPath).trim();
  const candidate = realPathBestEffort(path.isAbsolute(raw)
    ? path.resolve(raw)
    : path.resolve(ws, raw));
  const inside = (p) => p === ws || p.startsWith(ws + path.sep);
  if (!inside(candidate)) {
    fail(`${label} must be within GITHUB_WORKSPACE (got ${candidate}).`);
    return candidate;
  }
  return candidate;
}

function loadLocalConfig(workspace, configPath) {
  const file = path.isAbsolute(configPath)
    ? configPath
    : path.join(workspace, configPath);
  if (!fs.existsSync(file)) return null;
  try {
    return { data: JSON.parse(fs.readFileSync(file, 'utf8')), file };
  } catch (err) {
    fail(`Invalid or unreadable model config ${file}: ${err.message}`);
  }
  return null;
}

function redactUrl(url) {
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
    }
    // Drop query/fragment which may carry credentials or tokens.
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return String(url).replace(/\/\/[^/@]*@/, '//');
  }
}

async function fetchRemoteConfig(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const safeUrl = redactUrl(url);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'opencode-modelselect-action/1.0' },
    });
    if (!res.ok) {
      const reason = `HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`;
      if (res.status === 404) {
        notice(`Remote config not found (${reason}) at ${safeUrl}`);
      } else {
        warn(`Remote config fetch failed (${reason}) at ${safeUrl}`);
      }
      return null;
    }
    return await res.json();
  } catch (err) {
    const reason = err && err.name ? `${err.name}: ${err.message}` : String(err);
    warn(`Remote config fetch failed (${reason}) at ${safeUrl}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Provider inventory (`data/model-registry-v2.json`, the sole published
 * inventory): core/catalog.js flattens its variants into the catalog rows
 * the chain expands visibility from. Optional — a missing or unreadable
 * inventory degrades to the legacy single-model tiers.
 */
async function loadCatalog(workspace, catalogPath, catalogUrl, label = 'provider catalog') {
  if (catalogPath) {
    const file = path.isAbsolute(catalogPath)
      ? catalogPath
      : path.join(workspace, catalogPath);
    if (fs.existsSync(file)) {
      try {
        return { data: JSON.parse(fs.readFileSync(file, 'utf8')), file };
      } catch {
        warn(`Invalid ${label} ${file}: ignored.`);
        return null;
      }
    }
  }
  if (catalogUrl) {
    const remote = await fetchRemoteConfig(catalogUrl);
    if (remote) return { data: remote, file: catalogUrl };
  }
  return null;
}

/** Parse the `available-providers` input (comma-separated slugs). */
function parseProviders(value) {
  return String(value ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    'User-Agent': 'opencode-modelselect-action/1.0',
  };
}

async function checkGoAvailability(token, usageUrl) {
  let res;
  try {
    res = await fetchWithTimeout(usageUrl, { headers: authHeaders(token) });
  } catch (err) {
    return { available: null, reason: `go usage unreachable (${err?.message ?? err})` };
  }
  if (res.status === 401) {
    // Don't fail hard: the token may be valid for the other tier
    // (e.g. a Go-only key probing the free endpoint). Let the caller
    // try the next tier; it fails only when every tier rejects auth.
    return {
      available: false,
      reason: 'go rejected (401): token invalid or wrong scope for Go usage',
      authFailed: true,
    };
  }
  if (res.status === 403) {
    return { available: false, reason: 'go 403 (no active Go subscription)' };
  }
  if (res.status === 404) {
    return { available: false, reason: 'go usage endpoint not found (no Go plan?)' };
  }
  if (res.status === 429) {
    return { available: false, reason: 'go rate-limited (429)' };
  }
  if (!res.ok) {
    return { available: null, reason: `go usage HTTP ${res.status}` };
  }
  let data;
  try {
    data = await res.json();
  } catch {
    return { available: null, reason: 'go usage returned invalid JSON' };
  }
  const windows = parseGoUsageWindows(data);
  if (!windows) {
    return { available: null, reason: 'go usage returned an unknown payload shape' };
  }
  if (goWindowsExhausted(windows)) {
    const summary = windows
      .map((w) => `${w.name}=${w.percent === null ? '?' : `${w.percent}%`}`)
      .join(',');
    return { available: false, reason: `go quota exhausted (${summary})` };
  }
  return { available: true, reason: 'go quota available' };
}

async function probeOnce(token, url, body) {
  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { status: null, text: '', error: err?.message ?? String(err) };
  }
  let text = '';
  try {
    text = await res.text();
  } catch {
    // ignore
  }
  return { status: res.status, ok: res.ok, text };
}

function normalizeProbeTargets(probeEndpointsInput, probeUrl, probeResponsesUrl) {
  // Returns an array of { url, shape } describing which Zen probes to run.
  // Accepts the normalized `probe-endpoints` field (array of 'chat'/
  // 'responses' tokens or URLs) or falls back to probing both shapes.
  let entries = probeEndpointsInput;
  if (entries == null) entries = ['chat', 'responses'];
  if (typeof entries === 'string') {
    entries = entries.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    entries = ['chat', 'responses'];
  }
  const out = [];
  const seen = new Set();
  for (const e of entries) {
    const s = String(e).trim();
    if (!s) continue;
    let url = null;
    let shape = 'chat';
    if (/^https?:\/\//i.test(s)) {
      url = s;
      shape = s === probeResponsesUrl ? 'responses' : 'chat';
      if (s.includes('/responses')) shape = 'responses';
    } else if (s === 'chat') {
      url = probeUrl;
      shape = 'chat';
    } else if (s === 'responses') {
      url = probeResponsesUrl;
      shape = 'responses';
    } else {
      // Unknown token: keep historical both-shapes behavior.
      url = null;
    }
    if (url === null) {
      // Fall back to probing both shapes.
      for (const sh of ['chat', 'responses']) {
        const u = sh === 'responses' ? probeResponsesUrl : probeUrl;
        const key = `${sh}:${u}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ url: u, shape: sh });
      }
      continue;
    }
    const key = `${shape}:${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url, shape });
  }
  if (out.length === 0) {
    out.push({ url: probeUrl, shape: 'chat' });
    out.push({ url: probeResponsesUrl, shape: 'responses' });
  }
  return out;
}

async function checkFreeAvailability(
  token,
  probeUrl,
  probeResponsesUrl,
  freeModel,
  probeModelInput,
  probeEndpointsInput,
) {
  // Normalized config may supply the bare probe model id and the subset of
  // Zen endpoints to probe. Fall back to the historical behavior (strip the
  // engine prefix, probe both chat/completions and responses) when those
  // fields are absent so older configs keep working.
  const probeModel = probeModelInput
    ? String(probeModelInput).trim()
    : String(freeModel ?? '').trim().split('/').pop();

  // Resolve which probe targets to hit. Each target carries the URL and the
  // request shape ('chat' or 'responses') to send.
  const targets = normalizeProbeTargets(
    probeEndpointsInput,
    probeUrl,
    probeResponsesUrl,
  );

  const results = await Promise.all(
    targets.map((t) =>
      probeOnce(
        token,
        t.url,
        t.shape === 'responses'
          ? { model: probeModel, input: 'ping', max_output_tokens: 1 }
          : {
              model: probeModel,
              messages: [{ role: 'user', content: 'ping' }],
              max_tokens: 1,
              stream: false,
            },
      ),
    ),
  );
  const ranked = results.map((r) => classifyFreeProbe(r));
  const reasons = ranked.map((r) => r.reason);
  const reason = reasons.length === 1
    ? reasons[0]
    : reasons.every((r) => r === reasons[0])
      ? reasons[0]
      : reasons.join('; alt: ');
  if (ranked.some((r) => r.state === 'available')) {
    return { available: true, selectable: false, authFailed: false, reason };
  }
  if (ranked.some((r) => r.state === 'selectable')) {
    return { available: null, selectable: true, authFailed: false, reason };
  }
  if (ranked.some((r) => r.state === 'exhausted' || r.state === 'unavailable')) {
    return { available: false, selectable: false, authFailed: false, reason };
  }
  if (ranked.every((r) => r.state === 'authFailed')) {
    // Don't fail hard: the token may still be valid for Go. The caller
    // fails only when every tier rejects auth.
    return { available: false, selectable: false, authFailed: true, reason };
  }
  return { available: null, selectable: false, authFailed: false, reason };
}

async function resolveAutoTier({
  goModel,
  freeModel,
  token,
  usageUrl,
  probeUrl,
  probeResponsesUrl,
  probeModel,
  probeEndpoints,
  preference,
  maxWaitSec,
  pollIntervalSec,
}) {
  const order = preference === 'go-first' ? ['go', 'free'] : ['free', 'go'];
  const deadline = Date.now() + maxWaitSec * 1000;
  const reasons = { go: '', free: '' };
  let iterations = 0;
  // A tier is pickable when it is proven available (Go quota ok, free probe
  // 2xx) or selectable (free session-gate: the key is accepted and the free
  // route exists; free models serve the downstream OpenCode step even while
  // Go quota remains). Preference order decides: the preferred pickable
  // tier wins without consulting the other.
  const pickable = (r) => r.available || r.selectable;
  for (;;) {
    if (iterations >= MAX_AUTO_POLL_ITERATIONS) {
      warn(
        `tier='auto': poll iteration cap reached (${MAX_AUTO_POLL_ITERATIONS}); ` +
          'stopping to avoid unbounded polling.',
      );
      break;
    }
    iterations += 1;
    const authFailed = { go: false, free: false };
    const seen = {};
    for (const t of order) {
      if (t === 'go') {
        if (!goModel) {
          reasons.go = 'not configured';
          continue;
        }
        const r = await checkGoAvailability(token, usageUrl);
        reasons.go = r.reason;
        if (r.authFailed) authFailed.go = true;
        seen.go = r;
      } else {
        if (!freeModel) {
          reasons.free = 'not configured';
          continue;
        }
        const r = await checkFreeAvailability(
          token,
          probeUrl,
          probeResponsesUrl,
          freeModel,
          probeModel,
          probeEndpoints,
        );
        reasons.free = r.reason;
        if (r.authFailed) authFailed.free = true;
        seen.free = r;
      }
      if (pickable(seen[t])) return { tier: t, model: t === 'go' ? goModel : freeModel };
    }
    // Every configured tier rejected the token: retrying won't help.
    const goRejected = !goModel || authFailed.go;
    const freeRejected = !freeModel || authFailed.free;
    if ((goModel || freeModel) && goRejected && freeRejected) {
      fail("Input/token for tier='auto' rejected (401): invalid opencode-token.");
    }
    if (Date.now() >= deadline) break;
    const waitMs = Math.min(pollIntervalSec * 1000, Math.max(0, deadline - Date.now()));
    notice(
      `tier='auto': free[${reasons.free || '?'}] go[${reasons.go || '?'}]; ` +
        `retrying in ${Math.round(waitMs / 1000)}s.`,
    );
    if (waitMs > 0) await sleep(waitMs);
    else break;
  }
  return { tier: null, model: null, reasons };
}

async function main() {
  const taskTypeInput = getInput('task-type', { required: true });
  const tierInput = getInput('tier');
  const configUrl = getInput('config-url');
  const configPath = getInput('config-path', { fallback: 'data/model-config.json' });
  let fallbackModel = getInput('fallback-model');
  const maxCostInput = getInput('max-cost');
  const tokenInput = getInput('opencode-token');
  const token = tokenInput || (process.env.OPENCODE_API_KEY ?? '').trim();
  // Default tier: probe live quota when a token is available, else free.
  const tier = (tierInput || (token ? 'auto' : 'free')).toLowerCase();
  const preference = (
    getInput('auto-preference', { fallback: 'free-first' }) || 'free-first'
  ).toLowerCase();
  const usageUrl =
    getInput('usage-url', { fallback: DEFAULT_USAGE_URL }) || DEFAULT_USAGE_URL;
  const probeUrl =
    getInput('probe-url', { fallback: DEFAULT_PROBE_URL }) || DEFAULT_PROBE_URL;
  // Responses-API probe for free models served there (e.g. muse-spark
  // *-free). Empty means derive from probe-url, or reuse it when it is not
  // a chat/completions URL (as in tests with mock servers).
  let probeResponsesUrl = getInput('probe-responses-url');
  if (!probeResponsesUrl) {
    const derived = probeUrl.replace(/\/chat\/completions\/?$/, '/responses');
    probeResponsesUrl = derived !== probeUrl ? derived : probeUrl;
  }
  if (!probeResponsesUrl) probeResponsesUrl = DEFAULT_PROBE_RESPONSES_URL;
  const maxWaitInput = getInput('max-wait-seconds');
  const pollIntervalInput = getInput('poll-interval-seconds');

  if (tier !== 'go' && tier !== 'free' && tier !== 'auto') {
    fail(`Input 'tier' must be 'go', 'free' or 'auto', got '${tier}'.`);
  }
  if (preference !== 'free-first' && preference !== 'go-first') {
    fail(`Input 'auto-preference' must be 'free-first' or 'go-first', got '${preference}'.`);
  }
  let maxWaitSec = 0;
  if (maxWaitInput) {
    maxWaitSec = Number(maxWaitInput);
    if (!Number.isFinite(maxWaitSec) || maxWaitSec < 0) {
      fail(`Input 'max-wait-seconds' must be a non-negative number of seconds, got '${maxWaitInput}'.`);
    }
  }
  let pollIntervalSec = 60;
  if (pollIntervalInput) {
    pollIntervalSec = Number(pollIntervalInput);
    if (!Number.isFinite(pollIntervalSec) || pollIntervalSec <= 0) {
      fail(`Input 'poll-interval-seconds' must be a positive number of seconds, got '${pollIntervalInput}'.`);
    }
  }
  if (tier === 'auto' && !token) {
    fail(
      "Input 'tier' is 'auto' but no token was given: pass 'opencode-token' " +
        'or set OPENCODE_API_KEY.',
    );
  }

  let maxCost = null;
  if (maxCostInput) {
    maxCost = Number(maxCostInput);
    if (!Number.isFinite(maxCost) || maxCost < 0) {
      fail(`Input 'max-cost' must be a non-negative number (blended $/1M), got '${maxCostInput}'.`);
    }
  }

  const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
  const allowedHosts = getAllowedHosts();
  // Validate all outbound URLs up front (fail closed).
  validateUrl(configUrl, 'config-url', allowedHosts);
  validateUrl(usageUrl, 'usage-url', allowedHosts);
  validateUrl(probeUrl, 'probe-url', allowedHosts);
  validateUrl(probeResponsesUrl, 'probe-responses-url', allowedHosts);
  // confine local paths
  const safeConfigPath = confinePath(workspace, configPath, 'config-path');
  let config = null;
  let source = '';
  const local = loadLocalConfig(workspace, safeConfigPath);
  if (local) {
    config = local.data;
    source = 'local';
    notice(`Loaded model config from ${local.file}`);
  } else if (configUrl) {
    const remote = await fetchRemoteConfig(configUrl);
    if (remote) {
      config = remote;
      source = 'remote';
      notice(`Loaded model config from ${configUrl}`);
    }
  }

  if (!config) {
    fail(
      `Central model config unreachable (${configUrl || 'no config-url'}) ` +
        'and no local copy; cannot resolve a model.',
    );
  }

  // Sole published inventory (`data/model-registry-v2.json`): one entry per
  // model with its free/paid provider variants, loaded once. core/catalog.js
  // flattens its variants into catalog rows for the v1 chain, and
  // core/registry.js resolves variants directly from the same object.
  const allowedProviders = parseProviders(
    getInput('available-providers', { fallback: DEFAULT_PROVIDERS }),
  );
  const registryPath = getInput('registry-path', { fallback: 'data/model-registry-v2.json' });
  const registryUrl = getInput('registry-url', { fallback: DEFAULT_REGISTRY_URL });
  validateUrl(registryUrl, 'registry-url', allowedHosts);
  const safeRegistryPath = confinePath(workspace, registryPath, 'registry-path');
  const loadedRegistry = await loadCatalog(workspace, safeRegistryPath, registryUrl, 'provider inventory');
  const registry = loadedRegistry ? loadedRegistry.data : null;
  const catalog = registry;
  if (registry) {
    notice(`Loaded provider inventory from ${loadedRegistry.file} (providers: ${allowedProviders.join(', ')}).`);
  }

  const table = config['task-types'] ?? config.task_types;
  if (!table || typeof table !== 'object' || Array.isArray(table)) {
    fail(
      "Invalid model config: top-level 'task-types' object is missing. " +
        'The config is keyed by task-type only.',
    );
  }

  // The escape-hatch fallback must resolve to a model the config actually
  // serves. A retired model id (dropped from Zen and from the config) is
  // warned and ignored so a stale fallback never fails the whole job — the
  // task's own ranked chain is used instead. The warning keeps the stale
  // fallback visible without blocking maintenance auto-fix loops.
  const configuredModels = new Set();
  for (const tv of Object.values(table)) {
    if (!tv || typeof tv !== 'object' || Array.isArray(tv)) continue;
    for (const t of ['go', 'free']) {
      const v = tv[t];
      if (typeof v === 'string' && v) configuredModels.add(v);
    }
    for (const rk of ['go_ranked', 'free_ranked']) {
      const list = tv[rk];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item.model === 'string' && item.model) {
            configuredModels.add(item.model);
          }
        }
      }
    }
  }
  if (fallbackModel && !configuredModels.has(fallbackModel)) {
    warn(
      `Input 'fallback-model' '${fallbackModel}' is not in the model config ` +
        `(${configPath}): it is not a configured go/free or ranked model. ` +
        'Ignoring fallback-model and continuing without it. ' +
        'Regenerate data/model-config.json or pass a configured model id.',
    );
    fallbackModel = '';
  }

  const key = Object.keys(table).find(
    (k) => k.toLowerCase() === taskTypeInput.toLowerCase(),
  );

  let goModel = '';
  let freeModel = '';
  let entry = null;
  let probeModel = '';
  let probeEndpoints = null;
  if (key) {
    entry = table[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`Invalid model config: task-type '${key}' must be an object.`);
    }
    for (const t of ['go', 'free']) {
      const v = entry[t];
      if (v !== undefined && v !== null && typeof v !== 'string') {
        fail(`Invalid model config: task-type '${key}' tier '${t}' must be a string.`);
      }
    }
    goModel = entry.go || '';
    freeModel = entry.free || '';
    // Normalized probe metadata (additive; absent in older configs).
    probeModel =
      entry['probe-model'] ||
      entry.probe_model ||
      entry['probe-model'] ||
      '';
    probeEndpoints =
      entry['probe-endpoints'] ||
      entry.probe_endpoints ||
      entry['probe-endpoints'] ||
      null;
  }
  // Top-level normalized maps keyed by the (possibly prefixed) free model.
  if (config && freeModel) {
    const topProbeModel =
      (config['probe-model'] || config.probe_model || {})[freeModel];
    if (topProbeModel && !probeModel) probeModel = topProbeModel;
    const topProbeEndpoints =
      (config['probe-endpoints'] || config.probe_endpoints || {})[freeModel];
    if (topProbeEndpoints && !probeEndpoints) probeEndpoints = topProbeEndpoints;
  }

  let tierSelected = tier;
  let model = tier === 'auto' ? '' : tier === 'free' ? freeModel : goModel;
  let modelCost = '';
  let fromFallback = false;
  if (tier === 'auto') {
    if (!key) {
      if (fallbackModel) {
        warn(
          `No model configured for task-type='${taskTypeInput}'; using fallback-model.`,
        );
        model = fallbackModel;
        source = `${source}+fallback`;
        fromFallback = true;
      } else {
        fail(
          `No model resolved for task-type='${taskTypeInput}' tier='auto' ` +
            `(source: ${source}); add a '${taskTypeInput}' entry to data/model-config.json.`,
        );
      }
    } else if (!goModel && !freeModel) {
      if (fallbackModel) {
        warn(
          `No model configured for task-type='${key}'; using fallback-model.`,
        );
        model = fallbackModel;
        source = `${source}+fallback`;
        fromFallback = true;
      } else {
        fail(
          `No model resolved for task-type='${key}' tier='auto' ` +
            `(source: ${source}); add go/free entries to data/model-config.json.`,
        );
      }
    } else {
      const picked = await resolveAutoTier({
        goModel,
        freeModel,
        token,
        usageUrl,
        probeUrl,
        probeResponsesUrl,
        probeModel,
        probeEndpoints,
        preference,
        maxWaitSec,
        pollIntervalSec,
      });
      if (!picked.model) {
        if (fallbackModel) {
          warn(
            `tier='auto' found no available model for task-type='${key}' ` +
              `(free[${picked.reasons.free || '?'}] go[${picked.reasons.go || '?'}], ` +
              `preference=${preference}, waited ${maxWaitSec}s); using fallback-model.`,
          );
          model = fallbackModel;
          source = `${source}+fallback`;
          fromFallback = true;
        } else {
          fail(
            `No model available for task-type='${key}' tier='auto' ` +
              `(free[${picked.reasons.free || '?'}] go[${picked.reasons.go || '?'}], ` +
              `preference=${preference}, waited ${maxWaitSec}s); ` +
              'retry later, raise max-wait-seconds, or pass fallback-model.',
          );
        }
      } else {
        model = picked.model;
        tierSelected = picked.tier;
        notice(
          `tier='auto' selected '${tierSelected}' model '${model}' (preference=${preference}).`,
        );
      }
    }
  }
  if (!model && fallbackModel) {
    warn(
      `No model configured for task-type='${taskTypeInput}' tier='${tier}'; ` +
        'using fallback-model.',
    );
    model = fallbackModel;
    source = `${source}+fallback`;
    fromFallback = true;
  }
  if (!model) {
    fail(
      `No model resolved for task-type='${taskTypeInput}' tier='${tier}' ` +
        `(source: ${source}); add a '${taskTypeInput}' entry to data/model-config.json.`,
    );
  }

  // Provider-model v2 (preferred): the task entry names ONE model id and the
  // registry lists its free/paid provider variants. The runtime preference
  // (free-first/go-first) decides the order, availability comes from the
  // provider allowlist, and on equal cost+score an engine provider beats an
  // external one (core/registry.js). No v2 entry or no usable variant falls
  // back to the v1 chain below.
  let chainRefs = [];
  let checkedExclusions = [];
  let v2Picked = false;
  const v2Task = registry ? taskEntryV2(config, taskTypeInput) : null;
  if (!fromFallback && v2Task) {
    const v2Args = {
      taskEntry: v2Task.entry,
      registry,
      preference,
      tier: tierSelected === 'free' ? 'free' : tierSelected === 'go' ? 'go' : null,
      providers: allowedProviders,
      maxCost,
    };
    const v2Chain = buildV2Chain(v2Args);
    if (v2Chain.length > 0) {
      const first = v2Chain[0];
      chainRefs = v2Chain.map((c) => `${c.provider}/${c.model}`);
      const refStr = chainRefs[0];
      if (refStr !== model) {
        notice(
          `v2: task='${v2Task.key}' model='${v2Task.model}' -> '${refStr}' ` +
            `(${first.class}${first.cost === null ? '' : `, $${first.cost}/1M`}, preference=${preference}).`,
        );
      }
      model = refStr;
      modelCost = first.cost === null || first.cost === undefined ? '' : String(first.cost);
      tierSelected = first.class === 'free' ? 'free' : 'go';
      source = `${source}+v2`;
      v2Picked = true;
    } else {
      checkedExclusions = excludedVariants(v2Args);
      notice(
        `v2: registry has no usable variant for task='${v2Task.key}' ` +
          `(providers: ${allowedProviders.join(', ') || 'any'}); using the v1 chain.`,
      );
      warnExcluded(checkedExclusions, `v2 task='${v2Task.key}'`);
    }
  }

  // Chain resolution (v1 fallback): expand the task's provider-agnostic
  // `ranked` list into concrete provider/model candidates with the shared
  // core. The pick stays the same model class the tier probe validated
  // (free/paid); the chain only chooses the provider and the failover order.
  if (!v2Picked && !fromFallback && key && catalog && entry && Array.isArray(entry.ranked)) {
    const chain = buildChain({
      entry,
      catalog,
      mode: tierSelected === 'free' ? 'free' : tierSelected === 'go' ? 'go' : 'abs',
      preference,
      providers: allowedProviders,
      maxCost,
    });
    if (chain.length > 0) {
      chainRefs = chain.map((c) => `${c.provider}/${c.model}`);
      const first = chain[0];
      if (chainRefs[0] !== model) {
        notice(
          `chain: '${model || '—'}' -> '${chainRefs[0]}' ` +
            `(${first.class}${first.cost === null ? '' : `, $${first.cost}/1M`}).`,
        );
        model = chainRefs[0];
      }
      modelCost = first.cost === null || first.cost === undefined ? '' : String(first.cost);
    } else {
      checkedExclusions = checkedExclusions.concat(
        excludedV1Candidates({ entry, catalog, tier: tierSelected, providers: allowedProviders, maxCost }),
      );
      warn(
        `Provider chain empty for task-type='${key}' (providers: ${allowedProviders.join(', ') || 'any'}); ` +
          'keeping the configured model.',
      );
      warnExcluded(checkedExclusions, `task-type='${key}'`, model);
    }
  }

  if (maxCost !== null && !fromFallback && chainRefs.length === 0) {
    let budgeted;
    try {
      budgeted = selectWithinBudget(entry, key, tierSelected, model, maxCost, catalog ? indexCatalog(catalog) : null);
    } catch (err) {
      fail(err.message); // core throws; re-fail with the identical message
    }
    if (!budgeted.model) {
      if (fallbackModel) {
        warn(
          `No '${tierSelected}' model for task-type='${key}' fits max-cost=${maxCost} ` +
            `(${budgeted.hint}); using fallback-model.`,
        );
        warnExcluded(checkedExclusions, `task-type='${key}'`, fallbackModel);
        model = fallbackModel;
        source = `${source}+fallback`;
      } else {
        fail(
          `No '${tierSelected}' model for task-type='${key}' fits max-cost=${maxCost} ` +
            `(${budgeted.hint}); raise max-cost or pass fallback-model.`,
        );
      }
    } else {
      if (budgeted.model !== model) {
        warn(
          `Resolved model '${model}' is over max-cost=${maxCost}; ` +
            `using cheaper '${budgeted.model}' ($${budgeted.cost}/1M).`,
        );
      }
      model = budgeted.model;
      modelCost = budgeted.cost;
    }
  }

  writeOutputs({
    model,
    'model-go': goModel,
    'model-free': freeModel,
    'model-cost': modelCost,
    'model-chain': chainRefs.length > 0 ? JSON.stringify(chainRefs) : '',
    'config-source': source,
    'task-type': key ?? taskTypeInput,
    'tier-selected': tierSelected,
  });
  notice(
    `Selected model '${model}' for task-type='${key ?? taskTypeInput}' tier='${tier}'` +
      (tier === 'auto' ? ` (selected: ${tierSelected})` : '') +
      (modelCost ? ` (blended $${modelCost}/1M)` : '') +
      '.',
  );
}

main().catch((err) => fail(`Unexpected error: ${err?.message ?? err}`));
