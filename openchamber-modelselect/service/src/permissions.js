/* Deny-by-default permission decisions for `sessions.answerPermission`.
 *
 * `sessionAnswers` opts the service in to answering the agent's asks, but an
 * opt-in to answering is not an opt-in to allowing every permission. This
 * module makes the decision explicit and auditable:
 *
 * - Default deny: a `permission-asked` event is allowed only when its kind
 *   matches the project's `sessionPermissionAllowlist` or `safeKinds`, or when
 *   an unexpired in-memory grant exists for that session and kind.
 * - Grants are temporary and per-session/per-kind, bounded by `ttl` (ms).
 *   They live only in memory: a restart clears them, expiry revokes them, and
 *   `session-deleted` / `session-archived` removes the whole session at once.
 * - Every allow and deny is appended as one redacted JSONL line to the
 *   project's permission audit log. The log never stores body text, resources,
 *   messages, tokens or raw identifiers; identifiers are hashed.
 * - Backward compatibility: when neither `sessionPermissionAllowlist` nor
 *   `safeKinds` is configured, the previous allow-all behavior is preserved
 *   with a one-time warning so existing users are not broken silently.
 *
 * The functions are pure apart from the injectable audit writer and clock,
 * so tests can drive TTL expiry and warnings deterministically.
 */

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Default lifetime of one in-memory grant (ms). */
export const DEFAULT_TTL_MS = 60 * 1000;
/** Upper bound for a configured `ttl` (ms). */
export const MAX_TTL_MS = 24 * 60 * 60 * 1000;
/** Project-relative config carrying `sessionPermissionAllowlist`, `safeKinds`, `ttl`. */
export const PERMISSION_CONFIG_FILE = '.opencode/modelselect-permissions.json';
/** Project-relative audit log, inside the service-owned cache directory. */
export const AUDIT_FILE = 'permission-audit.jsonl';
export const AUDIT_MAX_LINES = 500;
export const AUDIT_MAX_BYTES = 256 * 1024;

/** Conservative read-only kinds enabled by `safeKinds: true`. */
export const BUILTIN_SAFE_KINDS = Object.freeze(['read', 'grep', 'glob', 'list', 'todoread']);

export const LEGACY_WARNING =
  '[modelselect] warning: sessionAnswers is on without sessionPermissionAllowlist or ' +
  'safeKinds; allowing every permission kind for backward compatibility. Configure ' +
  '.opencode/modelselect-permissions.json to switch to deny-by-default.';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;
const MAX_KIND_LEN = 128;

/** Normalize a kind or pattern for comparison, never for logging. */
export function normalizeKind(value) {
  return String(value == null ? '' : value)
    .replace(CONTROL_CHARS, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_KIND_LEN);
}

/**
 * A safe, loggable form of a kind: only simple permission-kind tokens survive.
 * Anything with spaces or unexpected characters is collapsed to `unknown`, so
 * resources, messages and secrets can never be echoed into the audit log.
 */
export function redactKind(value) {
  const kind = normalizeKind(value);
  if (!kind || kind.length > 64 || /[^a-z0-9_.:/*?-]/.test(kind)) return 'unknown';
  return kind;
}

/** Correlate decisions across the log without writing raw ids. */
export function redactId(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return 'none';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
}

/** Glob (`*`, `?`) or exact match, case-insensitive. */
function compilePattern(raw) {
  const pattern = normalizeKind(raw);
  if (!pattern) return null;
  let body = '^';
  for (const ch of pattern) {
    if (ch === '*') body += '.*';
    else if (ch === '?') body += '.';
    else body += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return { pattern, re: new RegExp(body + '$', 'i') };
}

/**
 * Compile allowlist entries. A string is a kind/pattern for any session; an
 * object may scope it to one `session` id (`{ session, kind }` / `{ session, pattern }`).
 */
function compileEntries(entries) {
  if (!Array.isArray(entries)) return [];
  const out = [];
  for (const entry of entries) {
    if (typeof entry === 'string') {
      const rule = compilePattern(entry);
      if (rule) out.push(Object.assign({ session: null, rule: redactKind(entry) }, rule));
    } else if (entry && typeof entry === 'object') {
      const raw = entry.kind || entry.pattern;
      const rule = compilePattern(raw);
      if (!rule) continue;
      const session = typeof entry.session === 'string' && entry.session.trim()
        ? entry.session.trim() : null;
      out.push(Object.assign({ session, rule: redactKind(raw) }, rule));
    }
  }
  return out;
}

/** Interpret the three permission config keys, with safe defaults. */
export function parsePermissionConfig(config) {
  const raw = (config && typeof config === 'object' && !Array.isArray(config)) ? config : {};
  const hasAllowlist = Array.isArray(raw.sessionPermissionAllowlist);
  const hasSafeKinds = raw.safeKinds !== undefined && raw.safeKinds !== null;
  const legacy = !hasAllowlist && !hasSafeKinds;
  const safeSource = raw.safeKinds === true
    ? BUILTIN_SAFE_KINDS
    : (Array.isArray(raw.safeKinds) ? raw.safeKinds : []);
  const ttl = typeof raw.ttl === 'number' && Number.isFinite(raw.ttl) && raw.ttl > 0
    ? Math.min(Math.floor(raw.ttl), MAX_TTL_MS)
    : DEFAULT_TTL_MS;
  return {
    legacy,
    ttl,
    allowlist: compileEntries(raw.sessionPermissionAllowlist),
    safeKinds: compileEntries(safeSource),
  };
}

/** Default audit writer: bounded rotation, atomic rename, errors never thrown. */
async function defaultAppendAudit(file, line, maxLines, maxBytes) {
  let tmp = null;
  try {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    let text = '';
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) throw e;
    }
    let lines = text.split('\n').filter(Boolean);
    lines.push(line);
    if (lines.length > maxLines) lines = lines.slice(-maxLines);
    let out = lines.join('\n') + '\n';
    while (Buffer.byteLength(out) > maxBytes && lines.length > 1) {
      lines.shift();
      out = lines.join('\n') + '\n';
    }
    if (Buffer.byteLength(out) > maxBytes) out = line.slice(0, maxBytes) + '\n';
    tmp = file + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
    await fsp.writeFile(tmp, out, 'utf8');
    await fsp.rename(tmp, file);
    tmp = null;
  } catch (e) {
    process.stderr.write('[modelselect] permission audit write failed: ' +
      String((e && e.message) || e).slice(0, 300) + '\n');
  } finally {
    if (tmp) {
      try { await fsp.unlink(tmp); } catch (e) { /* best effort cleanup */ }
    }
  }
}

/**
 * Create a permission gate with its own in-memory grant map.
 *
 * `now`, `warn`, `cacheDirOf` and `appendAudit` are injectable for tests.
 * `decide({ directory, sessionId, requestId, kind, config })` returns the
 * decision and writes one redacted audit line; `clearSession(id)` drops the
 * session's grants on `session-deleted` / `session-archived`.
 */
export function createPermissionGate(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const warn = typeof options.warn === 'function'
    ? options.warn
    : (msg) => process.stderr.write(msg + '\n');
  const cacheDirOf = typeof options.cacheDirOf === 'function'
    ? options.cacheDirOf
    : (directory) => path.join(String(directory || ''), '.opencode', '.modelselect-cache');
  const appendAudit = typeof options.appendAudit === 'function'
    ? options.appendAudit
    : defaultAppendAudit;
  const maxLines = Number.isInteger(options.maxLines) && options.maxLines > 0
    ? options.maxLines : AUDIT_MAX_LINES;
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes : AUDIT_MAX_BYTES;

  /** sessionId -> Map<kind, { requestId, at, until }> */
  const grants = options.grants instanceof Map ? options.grants : new Map();
  let warned = false;

  function prune(at) {
    for (const [sid, byKind] of grants) {
      for (const [kind, grant] of byKind) {
        if (!grant || !(grant.until > at)) byKind.delete(kind);
      }
      if (byKind.size === 0) grants.delete(sid);
    }
  }

  function activeGrant(sid, kind, requestId, at) {
    const byKind = grants.get(sid);
    if (!byKind) return null;
    const grant = byKind.get(kind);
    if (!grant || !(grant.until > at)) return null;
    // A grant is per-session/per-kind, not a standing rule: any ask of that
    // kind in this session is covered until `until`.
    return grant;
  }

  function rememberGrant(sid, kind, requestId, at, ttl) {
    let byKind = grants.get(sid);
    if (!byKind) {
      byKind = new Map();
      grants.set(sid, byKind);
    }
    byKind.set(kind, { requestId: String(requestId || ''), at, until: at + ttl });
  }

  function matchingRule(rules, kind, sid) {
    for (const entry of rules) {
      if (entry.session && entry.session !== sid) continue;
      if (entry.re.test(kind)) return entry.rule;
    }
    return null;
  }

  async function decide(input) {
    const at = now();
    const config = parsePermissionConfig(input && input.config);
    const sid = String((input && input.sessionId) || '');
    const requestId = String((input && input.requestId) || '');
    const kind = normalizeKind((input && input.kind) || '');
    const safeKind = redactKind(kind);
    const directory = (input && input.directory) || '';

    prune(at);

    let decision = 'deny';
    let reason = 'default-deny';
    let rule = null;

    if (config.legacy) {
      if (!warned) {
        warned = true;
        warn(LEGACY_WARNING);
      }
      decision = 'allow';
      reason = 'legacy-allow-all';
    } else {
      const grant = sid ? activeGrant(sid, safeKind, requestId, at) : null;
      if (grant) {
        decision = 'allow';
        reason = 'grant';
      } else {
        rule = matchingRule(config.safeKinds, safeKind, sid);
        if (rule) {
          decision = 'allow';
          reason = 'safe-kind';
        } else {
          rule = matchingRule(config.allowlist, safeKind, sid);
          if (rule) {
            decision = 'allow';
            reason = 'allowlist';
          }
        }
      }
    }

    if (decision === 'allow' && sid && safeKind !== 'unknown') {
      rememberGrant(sid, safeKind, requestId, at, config.ttl);
    }

    const entry = {
      v: 1,
      ts: new Date(at).toISOString(),
      decision,
      reason,
      kind: safeKind,
      session: redactId(sid),
      request: redactId(requestId),
    };
    if (rule) entry.rule = rule;
    if (config.legacy) entry.legacy = true;

    if (directory) {
      const file = path.join(cacheDirOf(directory), AUDIT_FILE);
      try {
        await appendAudit(file, JSON.stringify(entry), maxLines, maxBytes);
      } catch (e) {
        // Never break a permission decision because of audit I/O.
        process.stderr.write('[modelselect] permission audit failed: ' +
          String((e && e.message) || e).slice(0, 300) + '\n');
      }
    }

    return { allow: decision === 'allow', decision, reason, kind: safeKind, rule, legacy: config.legacy };
  }

  function clearSession(sessionId) {
    const sid = String(sessionId || '');
    return grants.delete(sid);
  }

  return { decide, clearSession, prune, grants };
}
