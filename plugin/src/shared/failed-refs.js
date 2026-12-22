'use strict';

/**
 * Per-session failed-ref ledger (fail-soft, Node-only).
 *
 * The in-memory failover episode is intentionally cleared on every new user
 * prompt, but a model that just failed is usually still broken on the next
 * turn (quota spent, runtime inventory stale, endpoint down). Without a
 * persisted, short-lived memory the plugin rebuilds the same ranked chain
 * from rank 1 and re-prints the same exclusion report on every prompt.
 *
 * This ledger records the refs a session failed on with the classified
 * reason. It is keyed by session, TTL-bounded, and capped; a new prompt never
 * clears it — only the TTL does. Selection-time availability merges fresh
 * entries into `latched`, so the chain skips them while building. The
 * durable latches (`free-quota.json`, `catalog-miss.json`) are untouched:
 * they keep their own, longer windows.
 *
 * TTL is 12 minutes: short enough for a genuinely recovered model to be
 * retried within a sitting, longer than the few seconds between prompts.
 * Every read/write prunes expired entries so the file stays bounded.
 * Every failure is best-effort: unreadable/unwritable files never throw.
 */

const fs = require('node:fs');
const path = require('node:path');
const { normalizeRef } = require('./core/chain');

const FAILED_REFS_BASENAME = 'failed-refs.json';
const FAILED_REF_TTL_MS = 12 * 60 * 1000;
const MAX_REFS_PER_SESSION = 50;
const MAX_SESSIONS = 200;

function ledgerFile(cacheDir) {
  return path.join(String(cacheDir), FAILED_REFS_BASENAME);
}

function readJson(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function sessionsOf(raw) {
  const sessions = raw && raw.sessions;
  return sessions && typeof sessions === 'object' && !Array.isArray(sessions) ? sessions : {};
}

/** Drop expired/malformed entries; returns the pruned map and a change flag. */
function pruneSessions(raw, now) {
  const sessions = sessionsOf(raw);
  const out = {};
  let changed = Boolean(raw) && Object.keys(sessions).length > 0 && !raw.sessions;
  for (const [sid, list] of Object.entries(sessions)) {
    const fresh = Array.isArray(list)
      ? list.filter((e) => e && Number(e.until) > Number(now) && normalizeRef(e.ref))
      : [];
    if (!Array.isArray(list) || fresh.length !== list.length) changed = true;
    if (fresh.length) out[sid] = fresh;
  }
  if (Object.keys(sessions).length !== Object.keys(out).length) changed = true;
  return { sessions: out, changed };
}

function mergeReason(prev, next) {
  const a = String(prev ?? '').trim();
  const b = String(next ?? '').trim() || 'unavailable';
  if (!a || a === 'unavailable' || a === b || a.includes(b)) return b;
  return `${a} + ${b}`.slice(0, 120);
}

/**
 * Fresh failed entries for one session as `{ ref, reason, at, until }[]`.
 * Prunes expired entries from the file on every read (best-effort write).
 * Never throws.
 */
function readFailedRefs(cacheDir, sessionID, now = Date.now()) {
  if (!cacheDir || !sessionID) return [];
  const file = ledgerFile(cacheDir);
  const raw = readJson(file);
  const { sessions, changed } = pruneSessions(raw, now);
  if (raw && changed) writeJson(file, { version: 1, sessions });
  const list = sessions[String(sessionID)];
  if (!Array.isArray(list)) return [];
  return list.map((e) => ({
    ref: normalizeRef(e.ref),
    reason: String(e.reason || 'unavailable'),
    refusalSource: e.refusalSource === 'explicit' || e.refusalSource === 'inferred' ? e.refusalSource : null,
    at: Number(e.at),
    until: Number(e.until),
  }));
}

/** Fresh normalized refs for one session; convenient for availability gates. */
function readFailedRefKeys(cacheDir, sessionID, now = Date.now()) {
  return readFailedRefs(cacheDir, sessionID, now).map((e) => e.ref);
}

/**
 * Record one failed ref. A null/empty reason only creates the entry (or keeps
 * the existing reason), so `markTried` cannot overwrite a classified cause.
 * Re-recording refreshes the TTL and merges a new reason into the same entry.
 * Evicts oldest-first at 50 refs/session and 200 sessions. Never throws.
 */
function recordFailedRef(cacheDir, sessionID, ref, reason, { now = Date.now(), ttlMs = FAILED_REF_TTL_MS, refusalSource } = {}) {
  const key = normalizeRef(ref);
  if (!cacheDir || !sessionID || !key) return null;
  const file = ledgerFile(cacheDir);
  const raw = readJson(file) || { version: 1, sessions: {} };
  const { sessions } = pruneSessions(raw, now);
  const sid = String(sessionID);
  const list = Array.isArray(sessions[sid]) ? sessions[sid].slice() : [];
  const idx = list.findIndex((e) => e && normalizeRef(e.ref) === key);
  const entry = {
    ref: key,
    reason: mergeReason(idx >= 0 ? list[idx].reason : '', reason),
    at: Number(now),
    until: Number(now) + Number(ttlMs),
  };
  // Refusal provenance only; a later non-refusal reason drops it.
  const source =
    refusalSource === 'explicit' || refusalSource === 'inferred'
      ? refusalSource
      : idx >= 0 && list[idx] && String(reason) === 'refusal'
        ? list[idx].refusalSource
        : null;
  if (source === 'explicit' || source === 'inferred') entry.refusalSource = source;
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  if (list.length > MAX_REFS_PER_SESSION) {
    list.sort((a, b) => Number(a && a.at) - Number(b && b.at));
    list.splice(0, list.length - MAX_REFS_PER_SESSION);
  }
  sessions[sid] = list;
  const ranked = Object.entries(sessions)
    .map(([id, entries]) => ({ id, at: Math.max(...entries.map((e) => Number(e && e.at) || 0)) }))
    .sort((a, b) => a.at - b.at);
  for (const stale of ranked.slice(0, Math.max(0, ranked.length - MAX_SESSIONS))) delete sessions[stale.id];
  writeJson(file, { version: 1, sessions });
  return entry;
}

/**
 * Drop one ref from a session's failed ledger so a bounded rate-limit wait can
 * retry the trigger ref. Returns true when an entry was removed. Never throws.
 */
function unmarkFailedRef(cacheDir, sessionID, ref, now = Date.now()) {
  const key = normalizeRef(ref);
  if (!cacheDir || !sessionID || !key) return false;
  const file = ledgerFile(cacheDir);
  const raw = readJson(file);
  if (!raw) return false;
  const { sessions } = pruneSessions(raw, now);
  const sid = String(sessionID);
  const list = Array.isArray(sessions[sid]) ? sessions[sid] : null;
  if (!list) return false;
  const kept = list.filter((e) => e && normalizeRef(e.ref) !== key);
  if (kept.length === list.length) return false;
  if (kept.length) sessions[sid] = kept;
  else delete sessions[sid];
  writeJson(file, { version: 1, sessions });
  return true;
}

module.exports = {
  FAILED_REFS_BASENAME,
  FAILED_REF_TTL_MS,
  MAX_REFS_PER_SESSION,
  MAX_SESSIONS,
  ledgerFile,
  readFailedRefs,
  readFailedRefKeys,
  recordFailedRef,
  unmarkFailedRef,
};
