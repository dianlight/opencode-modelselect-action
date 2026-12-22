'use strict';

/**
 * Exclusion log — bounded, redacted error evidence for excluded models.
 *
 * The Models tab can say WHY a model is excluded (a latch, spent Go quota, a
 * cost cap, a missing runtime entry), but the short reason string is all it
 * had. This module is the pure half of the evidence store:
 *
 *   `<cacheDir>/exclusion-log.json` =
 *   `{ version: 1, entries: [{ ref, at, until, updatedAt, kind, status,
 *      source, count, events: [{ at, kind, status, source, message,
 *      body }] }] }`
 *
 * The plugin writes it when a real failure is classified (HTTP status +
 * response body, retry error, catalog miss); the service reads it for
 * `GET /chain` and matches an entry to a chain row by ref. Entries are
 * keyed per model, capped, and expire: at least one hour after the last
 * event, or the quota latch's own window when that is longer.
 *
 * Bodies are redacted and truncated on the way in: a provider error can
 * quote request content or echo a credential, and this file is a log, not
 * a transcript. Nothing here throws.
 */

const { normalizeRef } = require('./chain');
const { latchKeyApplies } = require('./free-quota');

const EXCLUSION_LOG_BASENAME = 'exclusion-log.json';
const EXCLUSION_LOG_FILE = '.opencode/.modelselect-cache/' + EXCLUSION_LOG_BASENAME;
const EXCLUSION_MAX_REFS = 100;
const EXCLUSION_MAX_EVENTS = 4;
const EXCLUSION_BODY_MAX = 2048;
const EXCLUSION_MESSAGE_MAX = 400;
const EXCLUSION_DEFAULT_TTL_MS = 60 * 60 * 1000;

/** Human name per exclusion gate, shared by the service log and the panel. */
const EXCLUSION_GATE_LABELS = {
  latch: 'free-quota latch',
  'shared-backoff': 'shared 429 backoff',
  'go-quota': 'Go quota',
  maxCost: 'maxCost cap',
  provider: 'provider allowlist',
  inventory: 'runtime inventory',
  'off-side': 'off-side selection',
  runtime: 'runtime availability',
};

function exclusionGateLabel(gate) {
  return EXCLUSION_GATE_LABELS[gate] || str(gate);
}

function str(v) {
  return v == null ? '' : String(v);
}

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cut(s, max) {
  const t = str(s);
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}

const REDACTIONS = [
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b(?:sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}/g, '[redacted-key]'],
  [
    /\b((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|authorization|password)\b\s*["']?\s*[:=]\s*["']?)[^\s"',;}]{6,}/gi,
    '$1[redacted]',
  ],
];

/**
 * Strip credentials from free text before it is persisted or displayed.
 * Deliberately conservative: only recognizable secret shapes and
 * `key: value` pairs, so ordinary error prose survives. Never throws.
 */
function redactLog(text) {
  let out = str(text);
  try {
    for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  } catch (e) {
    return '';
  }
  return out;
}

function normalizeEvent(raw) {
  if (!isObject(raw)) return null;
  const at = Number(raw.at);
  if (!Number.isFinite(at)) return null;
  return {
    at,
    kind: str(raw.kind) || 'error',
    status: numOrNull(raw.status),
    source: str(raw.source),
    message: cut(redactLog(raw.message), EXCLUSION_MESSAGE_MAX),
    body: cut(redactLog(raw.body), EXCLUSION_BODY_MAX),
  };
}

/**
 * Normalize a payload into `[{ ref, at, until, updatedAt, kind, status,
 * source, count, events }]`. Unusable entries are dropped; an unusable
 * payload reads as `[]`. Pure, never throws.
 */
function exclusionEntries(raw) {
  if (!isObject(raw)) return [];
  const list = Array.isArray(raw.entries) ? raw.entries : [];
  const out = [];
  for (const e of list) {
    if (!isObject(e)) continue;
    const ref = normalizeRef(e.ref);
    const at = Number(e.at);
    const until = Number(e.until);
    if (!ref || !Number.isFinite(at) || !Number.isFinite(until)) continue;
    const events = [];
    const rawEvents = Array.isArray(e.events) ? e.events : [];
    for (const item of rawEvents) {
      const event = normalizeEvent(item);
      if (event) events.push(event);
    }
    out.push({
      ref,
      at,
      until,
      updatedAt: Number(e.updatedAt) || at,
      kind: str(e.kind) || 'error',
      status: numOrNull(e.status),
      source: str(e.source),
      count: Number(e.count) > 0 ? Number(e.count) : events.length,
      events: events.slice(-EXCLUSION_MAX_EVENTS),
    });
  }
  return out;
}

/**
 * The freshest entry that applies to `model` ("provider/model"; bare ids
 * tolerated through the latch matcher), or null. `entries` may be a raw
 * payload or a normalized list.
 */
function exclusionFor(entries, model, now) {
  const list = Array.isArray(entries) ? entries : exclusionEntries(entries);
  const key = str(model).trim();
  if (!key) return null;
  const t = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  let best = null;
  for (const entry of list) {
    if (!(Number(entry.until) > t)) continue;
    if (!latchKeyApplies(entry.ref, key)) continue;
    if (!best || Number(entry.updatedAt) > Number(best.updatedAt)) best = entry;
  }
  return best;
}

/**
 * Merge one failure observation into the log and return the next payload.
 * Existing fresh entries keep their first `at` and the longest window;
 * events are capped per ref and refs are capped oldest-first. Pure, never
 * throws.
 */
function recordExclusionEntry(raw, fields, now) {
  const t = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const f = isObject(fields) ? fields : {};
  const ref = normalizeRef(f.ref);
  const entries = exclusionEntries(raw).filter((e) => Number(e.until) > t);
  if (!ref || ref === '/') return { version: 1, entries };
  const wanted = numOrNull(f.until);
  const event = normalizeEvent({
    at: t,
    kind: f.kind,
    status: f.status,
    source: f.source,
    message: f.message,
    body: f.body,
  });
  const index = entries.findIndex((e) => e.ref === ref);
  const prev = index >= 0 ? entries[index] : null;
  const until = Math.max(
    prev ? Number(prev.until) || 0 : 0,
    wanted !== null && wanted > t ? wanted : 0,
    t + EXCLUSION_DEFAULT_TTL_MS,
  );
  const entry = prev
    ? {
        ref,
        at: prev.at,
        until,
        updatedAt: t,
        kind: event.kind,
        status: event.status,
        source: event.source,
        count: prev.count + 1,
        events: [...prev.events, event].slice(-EXCLUSION_MAX_EVENTS),
      }
    : {
        ref,
        at: t,
        until,
        updatedAt: t,
        kind: event.kind,
        status: event.status,
        source: event.source,
        count: 1,
        events: [event],
      };
  if (index >= 0) entries[index] = entry;
  else entries.push(entry);
  entries.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
  return { version: 1, entries: entries.slice(0, EXCLUSION_MAX_REFS) };
}

function iso(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : 'unknown';
}

/** "2h 15m" / "5m 30s" / "42s" for a retry countdown. */
function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(Number(ms) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return h + 'h ' + m + 'm';
  if (m > 0) return m + 'm ' + (s % 60) + 's';
  return s + 's';
}

/**
 * One entry as plain text for the panel's copy button. `options` may carry
 * the panel's context: `gate`, `latch` (the actual gate that excluded the row,
 * with `until`), `now`, `goPercent`, `maxCost`. Without a `gate`, `until` is
 * reported as the evidence-retention window, not as a retry deadline.
 */
function formatExclusionLog(entry, options) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const o = isObject(options) ? options : {};
  const now = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now();
  const lines = [];
  lines.push('model: ' + str(e.ref));
  // A gate is only a retry deadline when an actual latch/backoff excluded the
  // row. Otherwise `entry.until` is just the exclusion log's evidence window
  // (1h minimum), never a quota countdown for an unclassified 403/503.
  const gateUntil = numOrNull(o.latch && o.latch.until);
  const deadline = gateUntil !== null && gateUntil > 0 ? gateUntil : Number(e.until);
  const left = deadline - now;
  const cause = str(e.kind) + (o.gate ? ' · gate: ' + exclusionGateLabel(o.gate) : '');
  lines.push('cause: ' + cause);
  if (e.status !== null && e.status !== undefined) lines.push('status: HTTP ' + e.status);
  lines.push('detected: ' + iso(e.at));
  if (o.gate) {
    lines.push('expires: ' + iso(deadline) + (left > 0 ? ' (retry in ' + formatCountdown(left) + ')' : ''));
    if (gateUntil !== null && gateUntil !== Number(e.until)) lines.push('evidence until: ' + iso(e.until));
  } else {
    lines.push('evidence until: ' + iso(e.until) +
      (left > 0 ? ' (log kept for ' + formatCountdown(left) + ')' : ''));
  }
  if (o.goPercent !== null && o.goPercent !== undefined) lines.push('go monthly: ' + Math.round(Number(o.goPercent)) + '%');
  if (o.maxCost !== null && o.maxCost !== undefined) lines.push('maxCost: $' + o.maxCost + '/1M');
  lines.push('events: ' + (Number(e.count) || (Array.isArray(e.events) ? e.events.length : 0)));
  const events = Array.isArray(e.events) ? e.events : [];
  events.forEach((event, i) => {
    lines.push('');
    const head = ['[' + (i + 1) + ']', iso(event.at), str(event.source) || 'unknown',
      str(event.kind) || 'error', event.status !== null && event.status !== undefined ? 'HTTP ' + event.status : '']
      .filter(Boolean).join(' · ');
    lines.push(head);
    if (event.message) lines.push('message: ' + event.message);
    if (event.body) {
      lines.push('body:');
      lines.push(event.body);
    }
  });
  return lines.join('\n');
}

module.exports = {
  EXCLUSION_LOG_BASENAME,
  EXCLUSION_LOG_FILE,
  EXCLUSION_MAX_REFS,
  EXCLUSION_MAX_EVENTS,
  EXCLUSION_BODY_MAX,
  EXCLUSION_MESSAGE_MAX,
  EXCLUSION_DEFAULT_TTL_MS,
  EXCLUSION_GATE_LABELS,
  exclusionGateLabel,
  redactLog,
  exclusionEntries,
  exclusionFor,
  recordExclusionEntry,
  formatExclusionLog,
};
