'use strict';

/**
 * Shared per-session status reporting + router-sync switch.
 *
 * - Router-sync file: `<cacheDir>/routing-sync.json` = `{"sync":true|false}`.
 *   Default ON: a missing file, unreadable file, bad JSON, or a non-boolean
 *   `sync` all fall back to `true` — only an explicit `false` pauses the
 *   plugin's per-turn `~/.config/openchamber/routing.json` refresh (lets a
 *   user freeze OpenChamber's Jev routing table). No global fallback: the
 *   external `~/.config/openchamber/modelselect.json` `mode` key is gone
 *   with the on/off/auto modes.
 * - Status file: `<cacheDir>/status-<sessionID>.json` (sessionID sanitized
 *   to `[A-Za-z0-9-_]`, best-effort, never throws — including suggestOnly
 *   runs). Schema:
 *   `{ sessionID, taskType, tier, model, anchor, decision, goOk, think, variant,
 *      freeExhausted, goPercent, goLimited, budgetLimited, source,
 *      suggestOnly, media, updatedAt }`
 *   where `model` is `"provider/id"`, `anchor` is the virtual
 *   `modelselect/auto-*` ref the session routed through on that turn (null
 *   when it was not on a virtual anchor) and lets the extension know whether
 *   the open session is in auto mode, `decision` is `off|pinned|<choice>@<conf>`
 *   or `kept:<reason>`, `goOk` is the last quota-probe result
 *   (`true|false|null` when unknown / no probe ran), `think` is the task
 *   type's reasoning-effort hint
 *   (`default|minimal|low|medium|high|xhigh|null`, normalized
 *   case-insensitively), `variant` is the manual picker override on the
 *   session's virtual ref (same level vocabulary; null when unset — the
 *   effective effort is `variant ?? think`), `freeExhausted` is the free-tier soft-error
 *   latch (`true|false|null`; 12h for spent quota, 1h for transient
 *   rate limiting — see shared/freequota.js), `goPercent` is the worst Go
 *   window percent from the usage snapshot (`number|null`),
 *   `goLimited` flags an explicitly limited window (`boolean|null`),
 *   `budgetLimited` flags a spent live budget (`boolean|null`),
 *   `source` is the config source (`remote|cache|cache-stale…`),
 *   `media` is the requested non-text modalities detected this turn
 *   (`[]` when text-only), `limits` is the effective context/completion
 *   limit of the resolved pick (`{ context, output, source }`, tokens or
 *   null; `source` is `gateway|catalog|fallback|null`, resolved through the
 *   concrete model behind a routing alias by core/catalog.js
 *   `effectiveLimit`), and
 *   `updatedAt` is epoch ms.
 * - Auto provenance file: `<cacheDir>/auto-origin-<sessionID>.json` records
 *   the originating `auto-*` anchor when a virtual session fail-softs onto a
 *   real model, so the next context turn can return it to that anchor.
 *   Schema: `{ origin, concrete, failedRef, pendingReturn, updatedAt }`.
 *   It is best-effort like the status file and never blocks a turn.
 *
 * Zero dependencies, Node >= 20.
 */

const fs = require('node:fs');
const path = require('node:path');

/** Reasoning-effort levels accepted for `think`/`variant` (case-insensitive). */
const THINK_LEVELS = ['default', 'minimal', 'low', 'medium', 'high', 'xhigh'];

/** Normalize an effort level to lowercase, else null (unknown/absent). */
function thinkLevel(value) {
  const level = String(value ?? '').toLowerCase();
  return THINK_LEVELS.includes(level) ? level : null;
}

/** Sanitize a session ID for use in a file name: [A-Za-z0-9-_], max 128. */
function sanitizeSessionID(id) {
  const clean = String(id ?? 'default').replace(/[^A-Za-z0-9-_]/g, '_').slice(0, 128);
  return clean || 'default';
}

function routingSyncFile(cacheDir) {
  return path.join(String(cacheDir), 'routing-sync.json');
}

function statusFile(cacheDir, sessionID) {
  return path.join(String(cacheDir), `status-${sanitizeSessionID(sessionID)}.json`);
}

function autoOriginFile(cacheDir, sessionID) {
  return path.join(String(cacheDir), `auto-origin-${sanitizeSessionID(sessionID)}.json`);
}

function disabledFile(cacheDir, sessionID) {
  return path.join(String(cacheDir), `disabled-${sanitizeSessionID(sessionID)}.json`);
}

/**
 * Read the per-session auto provenance. Best-effort: anything missing or
 * malformed is treated as no provenance (a hands-off session). Never throws.
 */
function readAutoOrigin(cacheDir, sessionID) {
  try {
    const raw = JSON.parse(fs.readFileSync(autoOriginFile(cacheDir, sessionID), 'utf8'));
    if (!raw || typeof raw.origin !== 'string' || !raw.origin) return null;
    return {
      origin: raw.origin,
      concrete: typeof raw.concrete === 'string' && raw.concrete ? raw.concrete : null,
      failedRef: typeof raw.failedRef === 'string' && raw.failedRef ? raw.failedRef : null,
      pendingReturn: Boolean(raw.pendingReturn),
      failed: Boolean(raw.failed),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : null,
    };
  } catch {
    return null;
  }
}

/**
 * Write/merge the per-session auto provenance. A patch may change only one
 * field (e.g. the concrete ref after an explicit failover) without losing
 * the origin. Best-effort: returns the stored payload or null on failure.
 */
function writeAutoOrigin(cacheDir, sessionID, patch = {}) {
  try {
    const old = readAutoOrigin(cacheDir, sessionID) || {
      origin: null,
      concrete: null,
      failedRef: null,
      pendingReturn: false,
      failed: false,
    };
    const payload = {
      origin: patch.origin === undefined ? old.origin : (patch.origin || null),
      concrete: patch.concrete === undefined ? old.concrete : (patch.concrete || null),
      failedRef: patch.failedRef === undefined ? old.failedRef : (patch.failedRef || null),
      pendingReturn: patch.pendingReturn === undefined ? Boolean(old.pendingReturn) : Boolean(patch.pendingReturn),
      failed: patch.failed === undefined ? Boolean(old.failed) : Boolean(patch.failed),
      updatedAt: Date.now(),
    };
    if (!payload.origin) return null;
    const dir = String(cacheDir);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(autoOriginFile(dir, sessionID), JSON.stringify(payload), 'utf8');
    return payload;
  } catch {
    return null;
  }
}

/** Forget the session's auto provenance (return completed or user took over). */
function clearAutoOrigin(cacheDir, sessionID) {
  try {
    fs.unlinkSync(autoOriginFile(cacheDir, sessionID));
    return true;
  } catch {
    return false;
  }
}

/** Per-session modelselect disable (survives restart). Default OFF (enabled). */
function readModelselectDisabled(cacheDir, sessionID) {
  try {
    const raw = JSON.parse(fs.readFileSync(disabledFile(cacheDir, sessionID), 'utf8'));
    return Boolean(raw) && raw.disabled === true;
  } catch {
    return false;
  }
}

function writeModelselectDisabled(cacheDir, sessionID, disabled) {
  try {
    if (typeof disabled !== 'boolean') return false;
    const dir = String(cacheDir);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      disabledFile(dir, sessionID),
      JSON.stringify({ disabled, updatedAt: Date.now() }),
      'utf8',
    );
    return true;
  } catch {
    return false;
  }
}

function clearModelselectDisabled(cacheDir, sessionID) {
  try {
    fs.unlinkSync(disabledFile(cacheDir, sessionID));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the router-sync switch. Default ON — anything unusable (missing,
 * unreadable, bad JSON, non-boolean `sync`) means `true`; only an explicit
 * `false` pauses the per-turn routing.json refresh. Never throws, no
 * mtime cache (the file is tiny and read at most a couple of times per
 * turn).
 */
function readRoutingSync(cacheDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(routingSyncFile(cacheDir), 'utf8'));
    return Boolean(raw) && raw.sync === false ? false : true;
  } catch {
    return true;
  }
}

/**
 * Write the router-sync switch (`/modelselect sync on|off` path). Validates
 * a boolean, creates the cache dir. Best-effort: never throws, returns
 * true on success / false otherwise.
 */
function writeRoutingSync(cacheDir, sync) {
  try {
    if (typeof sync !== 'boolean') return false;
    const dir = String(cacheDir);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(routingSyncFile(dir), JSON.stringify({ sync }), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalize the effective-limit record of a pick. Keeps the alias identity
 * elsewhere in the payload; here only the resolved limit numbers and which
 * precedence layer answered them survive. Anything malformed is null.
 */
function normalizeLimits(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const context = num(value.context);
  const output = num(value.output);
  const source = ['gateway', 'catalog', 'fallback'].includes(String(value.source))
    ? String(value.source)
    : null;
  if (context === null && output === null) return null;
  return { context, output, source };
}

/**
 * Write the per-session status file. Best-effort: never throws, returns
 * the payload on success and null on failure.
 */
function writeStatus(cacheDir, sessionID, fields = {}) {
  try {
    const dir = String(cacheDir);
    fs.mkdirSync(dir, { recursive: true });
    const payload = {
      sessionID: String(sessionID ?? 'default'),
      taskType: fields.taskType ?? null,
      tier: fields.tier ?? null,
      model: fields.model ?? null,
      anchor: typeof fields.anchor === 'string' && fields.anchor ? fields.anchor : null,
      decision: fields.decision ?? null,
      goOk: typeof fields.goOk === 'boolean' ? fields.goOk : null,
      think: thinkLevel(fields.think),
      variant: thinkLevel(fields.variant),
      freeExhausted: typeof fields.freeExhausted === 'boolean' ? fields.freeExhausted : null,
      goPercent: typeof fields.goPercent === 'number' && Number.isFinite(fields.goPercent) ? fields.goPercent : null,
      goLimited: typeof fields.goLimited === 'boolean' ? fields.goLimited : null,
      budgetLimited: typeof fields.budgetLimited === 'boolean' ? fields.budgetLimited : null,
      source: String(fields.source ?? ''),
      suggestOnly: Boolean(fields.suggestOnly ?? false),
      media: Array.isArray(fields.media) ? fields.media.filter((m) => typeof m === 'string' && m) : [],
      limits: normalizeLimits(fields.limits),
      configured: typeof fields.configured === 'boolean' ? fields.configured : null,
      // Refusal classification provenance only (`explicit` | `inferred`); the
      // refusal cause itself lives in the failed-refs ledger. Never a body.
      refusalSource:
        fields.refusalSource === 'explicit' || fields.refusalSource === 'inferred' ? fields.refusalSource : null,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(statusFile(dir, sessionID), JSON.stringify(payload), 'utf8');
    return payload;
  } catch {
    return null;
  }
}

module.exports = {
  normalizeLimits,
  sanitizeSessionID,
  readRoutingSync,
  writeRoutingSync,
  routingSyncFile,
  writeStatus,
  statusFile,
  autoOriginFile,
  readAutoOrigin,
  writeAutoOrigin,
  clearAutoOrigin,
  disabledFile,
  readModelselectDisabled,
  writeModelselectDisabled,
  clearModelselectDisabled,
};
