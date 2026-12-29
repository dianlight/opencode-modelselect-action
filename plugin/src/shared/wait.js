'use strict';

/**
 * Manual `/modelselect wait` support (Node-only).
 *
 * Two files live in the plugin cache dir and have exactly ONE writer each,
 * so the service (a separate process) and the plugin can never clobber each
 * other's state:
 *
 * - `wait-<sessionID>.json`  — THE PLUGIN'S wait state for one session
 *   (`{ sessionID, armed, ref, phase, eligible, startedAt, deadline,
 *      updatedAt }`). The service only reads it to draw the Work Status row.
 * - `wait-requests.json`     — THE SERVICE'S arm/disarm requests from the
 *   panel, keyed by sessionID: `{ <sid>: { armed, nonce, ref, at } }`. The
 *   plugin polls it on a low-frequency timer and applies each `nonce` once;
 *   it never writes the file.
 *
 * The pure helpers below carry no timer/fs effects so the sim harness can
 * exercise the scheduling decisions directly:
 *
 * - `parseWaitDuration` turns `30s` / `15m` / `2h` / `500ms` / bare ms into
 *   milliseconds (null when the token is not a duration at all — a `ref`
 *   never parses, which is how the command tells the two arguments apart).
 * - `waitBlockers` answers "can this wait wake now?": with an explicit ref
 *   only a latch on THAT ref blocks; with no ref the wait is satisfied as
 *   soon as one chain model is free, so it reports blockers only when every
 *   chain model is latched (unknown chain => any latch blocks, conservatively).
 * - `nextWaitWakeAt` picks the earliest latch expiry, clamped to the cap.
 */

const fs = require('node:fs');
const path = require('node:path');

const { latchEntries, latchKeyApplies, freeQuotaFresh } = require('./core/free-quota');

const WAIT_REQUESTS_FILE = 'wait-requests.json';
// Default cap for `/modelselect wait` and the panel's arm button. The cap is
// NOT the sleep: the wait wakes at the earliest latch expiry and only stops
// early at the cap when nothing clears before it.
const DEFAULT_WAIT_MAX_MS = 12 * 60 * 60 * 1000;

/** The panel's arm/disarm request file (service-written, plugin-read). */
function waitRequestsFile(cacheDir) {
  return path.join(String(cacheDir), WAIT_REQUESTS_FILE);
}

/** The plugin's per-session wait state file (plugin-written, service-read). */
function waitStateFile(cacheDir, sessionID) {
  const clean = String(sessionID ?? '').replace(/[^A-Za-z0-9-_]/g, '_');
  return path.join(String(cacheDir), `wait-${clean || 'default'}.json`);
}

/**
 * Read the panel's arm/disarm requests. Anything unreadable is `{}`: a
 * missing file simply means nobody pressed the button yet.
 */
function readWaitRequests(cacheDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(waitRequestsFile(cacheDir), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [sid, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== 'object') continue;
      out[String(sid)] = {
        armed: Boolean(entry.armed),
        nonce: typeof entry.nonce === 'string' ? entry.nonce : '',
        ref: typeof entry.ref === 'string' && entry.ref ? entry.ref : null,
        at: Number(entry.at) || 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** Read one session's wait state; `null` when absent or unreadable. */
function readWaitState(cacheDir, sessionID) {
  if (!sessionID) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(waitStateFile(cacheDir, sessionID), 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return raw.armed === true ? raw : null;
  } catch {
    return null;
  }
}

/** Write one session's wait state (plugin-owned). Returns true on success. */
function writeWaitState(cacheDir, sessionID, state) {
  if (!sessionID || !state) return false;
  try {
    const file = waitStateFile(cacheDir, sessionID);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/** Drop one session's wait state file; best-effort, never throws. */
function clearWaitState(cacheDir, sessionID) {
  if (!sessionID) return false;
  try {
    fs.unlinkSync(waitStateFile(cacheDir, sessionID));
    return true;
  } catch {
    return false;
  }
}

/**
 * `30s` / `15m` / `2h` / `500ms` / bare milliseconds -> ms, or `null` when
 * the token is not a duration. Refs (`provider/model`) never match, which is
 * what lets the command parse `wait <ref> <duration>` positionally.
 */
function parseWaitDuration(text) {
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0) return null;
  const unit = (m[2] || 'ms').toLowerCase();
  const mult = unit === 'h' ? 3600000 : unit === 'm' ? 60000 : unit === 's' ? 1000 : 1;
  const ms = Math.round(n * mult);
  return Number.isFinite(ms) ? ms : null;
}

function blockerOf(entry) {
  return {
    ref: String(entry.key || entry.model || '*'),
    kind: String(entry.kind || 'latch'),
    until: Number(entry.until) || 0,
  };
}

/**
 * The latches that still block a wait target, evaluated at `now`.
 *
 * - `ref` given  -> strict: only latches on that exact ref block.
 * - no `ref`     -> any chain model counts: blockers exist only when EVERY
 *                   chain model in `chain` is latched. An unknown (empty)
 *                   chain falls back to "any latch blocks" so the wait never
 *                   claims availability it cannot prove.
 *
 * Returns `[]` when the wait may wake.
 */
function waitBlockers(rawLatches, { chain, ref, now } = {}) {
  const at = Number.isFinite(now) ? now : Date.now();
  const fresh = latchEntries(rawLatches).filter((entry) => freeQuotaFresh(entry, at));
  if (!fresh.length) return [];
  if (ref) {
    const key = String(ref);
    return fresh.filter((entry) => latchKeyApplies(entry.key, key)).map(blockerOf);
  }
  const targets = (Array.isArray(chain) ? chain : [])
    .map((r) => String(r ?? '').trim())
    .filter(Boolean);
  if (!targets.length) return fresh.map(blockerOf);
  // Count per TARGET, not per entry: the legacy global '*' latch is one
  // entry that can satisfy several targets, and deduping it would make a
  // long chain look partly free.
  const hits = new Set();
  let hitCount = 0;
  for (const target of targets) {
    const hit = fresh.find((entry) => latchKeyApplies(entry.key, target));
    if (hit) {
      hitCount += 1;
      hits.add(hit);
    }
  }
  if (hitCount < targets.length) return []; // at least one chain model is free
  return [...hits].map(blockerOf);
}

/**
 * When to look again. No blockers left means "now" (the wait may wake);
 * otherwise the earliest blocker expiry, never past the cap. A blocker with
 * no usable expiry means only the cap can end the wait.
 */
function nextWaitWakeAt(blockers, deadline, now) {
  const list = Array.isArray(blockers) ? blockers : [];
  const at = Number(now);
  if (!list.length) return at;
  const untils = list
    .map((b) => Number(b && b.until))
    .filter((u) => Number.isFinite(u) && u > at);
  if (!untils.length) return Number(deadline);
  const earliest = Math.min.apply(null, untils);
  const cap = Number(deadline);
  return Number.isFinite(cap) ? Math.min(earliest, cap) : earliest;
}

/** One line of remaining blockers for the give-up message. */
function formatWaitBlockers(blockers) {
  const list = Array.isArray(blockers) ? blockers : [];
  if (!list.length) return 'none recorded';
  return list
    .map((b) => `${b.ref} (${b.kind})`)
    .slice(0, 8)
    .join(', ') + (list.length > 8 ? ` +${list.length - 8} more` : '');
}

module.exports = {
  WAIT_REQUESTS_FILE,
  DEFAULT_WAIT_MAX_MS,
  waitRequestsFile,
  waitStateFile,
  readWaitRequests,
  readWaitState,
  writeWaitState,
  clearWaitState,
  parseWaitDuration,
  waitBlockers,
  nextWaitWakeAt,
  formatWaitBlockers,
};
