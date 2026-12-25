'use strict';

/**
 * Token resolution for the Zen/Go probes (tier `auto` and Jev).
 *
 * Why this exists: `OPENCODE_API_KEY` only reaches the plugin when the
 * OpenCode server inherited the shell environment. GUI hosts do not —
 * OpenChamber (web/desktop) spawns its own OpenCode server from a managed
 * config, so `process.env.OPENCODE_API_KEY` is empty there and tier `auto`
 * silently degraded to `free` (Jev reported `kept:no-token`).
 *
 * The key is already on disk: `/connect` stores provider credentials in
 * OpenCode's auth store (`<data>/opencode/auth.json`, default
 * `~/.local/share/opencode/auth.json`). So the fallback chain is:
 *
 *   1. the `token` / `opencode-token` option (explicit wins)
 *   2. `OPENCODE_API_KEY` from the environment
 *   3. the `opencode` (Zen) key in auth.json, then `opencode-go`
 *
 * Anything unusable (no file, bad JSON, missing/non-api entry) yields an
 * empty token, which keeps the current behavior: tier `auto` degrades to
 * `free` instead of failing the session. The key is never logged.
 *
 * Zero dependencies, Node >= 20.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Provider ids in probe order: Zen first, then Go. Both hold the same key
// for accounts connected on opencode.ai/auth, but Go-only keys exist too.
const PROVIDER_IDS = ['opencode', 'opencode-go'];

/** Home directory from the environment (deterministic under tests), else os. */
function homeDir(env) {
  const home = String(env.HOME ?? env.USERPROFILE ?? '').trim();
  if (home) return home;
  try {
    return os.homedir();
  } catch {
    return '';
  }
}

/**
 * Candidate auth.json paths, most specific first. `OPENCODE_AUTH_JSON` is
 * honored when set (upstream configurable-location request); otherwise the
 * XDG data dir wins over the `~/.local/share` default. Duplicates removed.
 */
function authFileCandidates(env = process.env) {
  const out = [];
  const push = (p) => {
    if (p && !out.includes(p)) out.push(p);
  };
  push(String(env.OPENCODE_AUTH_JSON ?? '').trim());
  const dataHome = String(env.XDG_DATA_HOME ?? '').trim() || path.join(homeDir(env), '.local', 'share');
  if (dataHome) push(path.join(dataHome, 'opencode', 'auth.json'));
  return out;
}

function nowMs() { return Date.now(); }

/** Normalize a seconds-or-ms timestamp to ms. Values < 1e12 are seconds. */
function toMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value < 1e12 ? value * 1000 : value;
}

/** Expiry check: true when the entry carries an expired exp/expires_at. */
function isExpiredEntry(entry, now = nowMs()) {
  if (!entry || typeof entry !== 'object') return false;
  const exp = entry.exp ?? entry.expires ?? entry.expiry;
  const expMs = toMs(exp);
  if (expMs !== null) return expMs <= now;
  const ea = entry.expires_at ?? entry.expiresAt ?? entry.expiry_at;
  const eaMs = toMs(ea);
  if (eaMs !== null) return eaMs <= now;
  // string ISO date fallback
  for (const v of [entry.exp, entry.expires, entry.expires_at, entry.expiresAt]) {
    if (typeof v === 'string' && v.trim()) {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return t <= now;
    }
  }
  return false;
}

function normalizeList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(/[,\s]+/).map((v) => v.trim()).filter(Boolean);
  if (value == null) return [];
  return [String(value).trim()].filter(Boolean);
}

function consoleVariant(id) {
  const s = String(id ?? '').trim();
  return s.startsWith('console-') ? s.slice('console-'.length) : `console-${s}`;
}
function compatibleId(a, b) {
  const x = String(a ?? '').trim();
  const y = String(b ?? '').trim();
  if (!x || !y) return true;
  if (x === y) return true;
  return consoleVariant(x) === y || consoleVariant(y) === x;
}

/** Provider/endpoint affinity + scope/audience checks. */
function entryUsable(entry, context = {}) {
  if (!entry || typeof entry !== 'object') {
    // string entries have no metadata: usable
    if (typeof entry === 'string') return true;
    return false;
  }
  if (typeof entry.type === 'string' && entry.type !== 'api') return false;
  if (isExpiredEntry(entry, context.now)) return false;

  const requestedProvider = context.providerID ?? context.provider;
  // provider affinity
  const entryProvider = entry.provider ?? entry.providerID ?? entry.forProvider;
  if (entryProvider && requestedProvider && !compatibleId(entryProvider, requestedProvider)) return false;

  // endpoint / audience affinity
  const entryEndpoint = entry.endpoint ?? entry.endpointPath ?? entry.audience ?? entry.aud ?? entry.forEndpoint;
  const requestedEndpoint = context.endpointPath ?? context.endpoint ?? context.audience;
  if (entryEndpoint && requestedEndpoint && String(entryEndpoint).trim() !== String(requestedEndpoint).trim()) {
    return false;
  }
  // If entry endpoint present but no requested endpoint, keep (backward compat) unless provider mismatch already handled.

  // scope checks
  const haveScopes = normalizeList(entry.scope ?? entry.scopes);
  const requiredScopes = normalizeList(context.scopes ?? context.scope ?? context.requiredScopes ?? context.requiredScope);
  if (requiredScopes.length && haveScopes.length) {
    if (!requiredScopes.every((s) => haveScopes.includes(s))) return false;
  }
  // audience required
  const requiredAudience = context.audience ?? context.aud;
  if (requiredAudience && (entry.audience || entry.aud) && String(entry.audience ?? entry.aud).trim() !== String(requiredAudience).trim()) {
    return false;
  }

  // provider/endpoint affinity via explicit `for` fields already handled.
  return true;
}

/** First usable api key for a provider entry; '' for oauth/empty/expired/mismatched entries. */
function keyFromEntry(entry, context = {}) {
  if (typeof entry === 'string') return entry.trim();
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.type === 'string' && entry.type !== 'api') return ''; // oauth etc: unusable here
  if (!entryUsable(entry, context)) return '';
  // If entry has no key but has token field
  const key = typeof entry.key === 'string' ? entry.key.trim() : (typeof entry.token === 'string' ? entry.token.trim() : '');
  return key;
}

let cached; // undefined = not read yet; null = read, nothing usable found

/** Drop the memoized auth.json read (tests, and after a `/connect`). */
function clearAuthCache() {
  cached = undefined;
}

/**
 * Read the OpenCode auth store and return `{ token, source }`, where source
 * is the provider id it came from ('opencode' / 'opencode-go'). Never
 * throws: returns `{ token: '', source: '' }` when nothing is usable.
 */
function readAuthToken(env = process.env) {
  if (cached !== undefined) return cached;
  cached = { token: '', source: '' };
  for (const file of authFileCandidates(env)) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue; // missing / unreadable / bad JSON: try the next candidate
    }
    if (!data || typeof data !== 'object') continue;
    for (const id of PROVIDER_IDS) {
      const entry = data[id];
      const token = keyFromEntry(entry, { providerID: id });
      if (token) {
        cached = { token, source: id };
        return cached;
      }
    }
  }
  return cached;
}

/**
 * Full resolution chain for the probe token. `source` is one of `option`,
 * `env`, `auth.json` (or the provider id), or `none`.
 */
function resolveToken(raw = {}, env = process.env) {
  const explicit = String(raw.token || raw['opencode-token'] || '').trim();
  if (explicit) return { token: explicit, source: 'option' };
  const fromEnv = String(env.OPENCODE_API_KEY ?? '').trim();
  if (fromEnv) return { token: fromEnv, source: 'env' };
  const fromAuth = readAuthToken(env);
  if (fromAuth.token) return { token: fromAuth.token, source: `auth.json:${fromAuth.source}` };
  return { token: '', source: 'none' };
}

function isCustomEndpointPath(value) {
  const raw = String(value ?? '').trim();
  return raw === '/inference/custom' || raw.startsWith('/inference/custom/');
}

/**
 * Per-provider bearer token, mirroring v2 tokenForProvider. Checks expiry/scope/
 * audience/provider affinity on auth entries. Never throws, never logs.
 */
function tokenForProvider(providerID, endpointPath, rawOptions = {}, env = process.env) {
  try {
    const explicit = String((rawOptions && (rawOptions.token || rawOptions['opencode-token'])) || '').trim();
    if (explicit) return explicit;
    const fromEnv = String((env && env.OPENCODE_API_KEY) ?? '').trim();
    if (fromEnv) return fromEnv;
    const customRoute = isCustomEndpointPath(endpointPath);
    const pid = String(providerID ?? '').trim();
    if (pid && !customRoute) {
      const bare = pid.startsWith('console-') ? pid.slice('console-'.length) : pid;
      const ids = [...new Set(bare === pid ? [`console-${pid}`, pid] : [pid, bare])];
      for (const file of authFileCandidates(env)) {
        let data = null;
        try {
          data = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
        } catch {
          continue;
        }
        if (!data || typeof data !== 'object') continue;
        for (const id of ids) {
          const entry = data[id];
          const token = keyFromEntry(entry, {
            providerID: pid,
            endpointPath,
            now: Date.now(),
          });
          if (token) return token;
        }
      }
    }
    // fallback to shared resolveToken chain
    const r = resolveToken(rawOptions || {}, env);
    return r.token || '';
  } catch {
    return '';
  }
}

module.exports = {
  resolveToken,
  readAuthToken,
  clearAuthCache,
  authFileCandidates,
  homeDir,
  keyFromEntry,
  entryUsable,
  isExpiredEntry,
  tokenForProvider,
  PROVIDER_IDS,
};
