'use strict';

/**
 * Exclusion log writer (fail-soft, Node-only).
 *
 * The pure format and the merge rules live in `core/exclusion-log.js`
 * (vendored under `shared/core/`); this module only reads and writes
 * `<cacheDir>/exclusion-log.json` for the Models tab's exclusion detail.
 *
 * The service reads the file for `GET /chain` and matches entries to chain
 * rows by ref. The plugin records one observation per classified failure
 * (HTTP status + body, retry error, catalog miss) and never throws: a log
 * write must never break a turn.
 */

const fs = require('node:fs');
const path = require('node:path');
const { normalizeRef } = require('./core/chain');
const {
  EXCLUSION_LOG_BASENAME,
  exclusionEntries,
  recordExclusionEntry,
} = require('./core/exclusion-log');

function exclusionLogFile(cacheDir) {
  return path.join(String(cacheDir), EXCLUSION_LOG_BASENAME);
}

/** Read the raw log; missing/unusable files read as null. Never throws. */
function readExclusionLog(cacheDir) {
  if (!cacheDir) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(exclusionLogFile(cacheDir), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Merge one failure observation and persist it. `fields`:
 * `{ ref, kind, status, source, message, body, until }` (`until` is the
 * latch deadline when the failure latched). Returns the stored entry or
 * null when it could not be written. Never throws.
 */
function recordExclusion(cacheDir, fields = {}, now = Date.now()) {
  if (!cacheDir || !fields || !fields.ref) return null;
  try {
    const next = recordExclusionEntry(readExclusionLog(cacheDir), fields, now);
    fs.mkdirSync(String(cacheDir), { recursive: true });
    fs.writeFileSync(exclusionLogFile(cacheDir), JSON.stringify(next), 'utf8');
    const ref = normalizeRef(fields.ref);
    return exclusionEntries(next).find((e) => e.ref === ref) || null;
  } catch {
    return null;
  }
}

/** Fresh entries for `now` (expired ones are not returned). Never throws. */
function readExclusions(cacheDir, now = Date.now()) {
  try {
    return exclusionEntries(readExclusionLog(cacheDir)).filter((e) => Number(e.until) > Number(now));
  } catch {
    return [];
  }
}

module.exports = {
  exclusionLogFile,
  readExclusionLog,
  recordExclusion,
  readExclusions,
};
