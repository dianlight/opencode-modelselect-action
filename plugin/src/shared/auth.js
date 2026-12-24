'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROVIDER_IDS = ['opencode', 'opencode-go'];

function homeDir(env) {
  const home = String(env.HOME ?? env.USERPROFILE ?? '').trim();
  if (home) return home;
  try {
    return os.homedir();
  } catch {
    return '';
  }
}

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

function toMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value < 1e12 ? value * 1000 : value;
}

function isExpiredEntry(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return false;
  const exp = entry.exp ?? entry.expires ?? entry.expiry;
  const expMs = toMs(exp);
  if (expMs !== null) return expMs <= now;
  const ea = entry.expires_at ?? entry.expiresAt ?? entry.expiry_at;
  const eaMs = toMs(ea);
  if (eaMs !== null) return eaMs <= now;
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

function entryUsable(entry, context = {}) {
  if (typeof entry === 'string') return true;
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.type === 'string' && entry.type !== 'api') return false;
  if (isExpiredEntry(entry, context.now ?? Date.now())) return false;

  const requestedProvider = context.providerID ?? context.provider;
  const entryProvider = entry.provider ?? entry.providerID ?? entry.forProvider;
  if (entryProvider && requestedProvider && !compatibleId(entryProvider, requestedProvider)) return false;

  const entryEndpoint = entry.endpoint ?? entry.endpointPath ?? entry.audience ?? entry.aud ?? entry.forEndpoint;
  const requestedEndpoint = context.endpointPath ?? context.endpoint ?? context.audience;
  if (entryEndpoint && requestedEndpoint && String(entryEndpoint).trim() !== String(requestedEndpoint).trim()) return false;

  const haveScopes = normalizeList(entry.scope ?? entry.scopes);
  const requiredScopes = normalizeList(context.scopes ?? context.scope ?? context.requiredScopes ?? context.requiredScope);
  if (requiredScopes.length && haveScopes.length) {
    if (!requiredScopes.every((s) => haveScopes.includes(s))) return false;
  }

  const requiredAudience = context.audience ?? context.aud;
  if (requiredAudience && (entry.audience || entry.aud) && String(entry.audience ?? entry.aud).trim() !== String(requiredAudience).trim()) {
    return false;
  }
  return true;
}

function keyFromEntry(entry, context = {}) {
  if (typeof entry === 'string') return entry.trim();
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.type === 'string' && entry.type !== 'api') return '';
  if (!entryUsable(entry, context)) return '';
  const key = typeof entry.key === 'string' ? entry.key.trim() : (typeof entry.token === 'string' ? entry.token.trim() : '');
  return key;
}

let cached;
function clearAuthCache() {
  cached = undefined;
}

function readAuthToken(env = process.env) {
  if (cached !== undefined) return cached;
  cached = { token: '', source: '' };
  for (const file of authFileCandidates(env)) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object') continue;
    for (const id of PROVIDER_IDS) {
      const token = keyFromEntry(data[id], { providerID: id });
      if (token) {
        cached = { token, source: id };
        return cached;
      }
    }
  }
  return cached;
}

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
          data = JSON.parse(fs.readFileSync(file, 'utf8'));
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
