'use strict';

/**
 * Free-tier quota latch + failure classifiers — shared pure decision core
 * (no dependencies, browser-safe).
 *
 * Vendored into `github-action/src/shared/core/` and
 * `plugin/src/shared/core/` by `scripts/build-core.js`; edit `core/`,
 * never the vendored copies.
 *
 * Two origins, moved verbatim (no policy unification):
 * - latch freshness/matching (`freeQuotaFresh`, `latchEntries`,
 *   `latchKeyApplies`, `latchPredicate`) lived in the routing sync;
 * - failure classifiers + windows (`classifyFreeExhaustion`,
 *   `classifyFreeFailure`, `isRateLimitSignal`, `isFreeModelRef`, the
 *   regexes, the TTL constants) lived in the plugin free-quota writer.
 *
 * `now` is injectable for tests; defaults to Date.now() so the status
 * bundle (browser) works unchanged. Nothing here ever throws.
 */

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// Default quota-exhaustion window; transient rate limiting is stored with
// its own shorter `until` by the writer.
const FREE_QUOTA_TTL_MS = 12 * 60 * 60 * 1000; // fresh for 12h from the first detection

// Transient rate limiting gets a shorter recovery window than spent quota.
const FREE_RATE_LIMIT_TTL_MS = 60 * 60 * 1000;

// A 429 is an ACCOUNT-wide signal, not a per-model one: the free tier limits
// the key, so every free model is affected at once. One shared backoff entry
// (the legacy global `'*'` latch) is written instead of one latch per model,
// and it clears quickly enough that a burst does not exclude the whole free
// tier for an hour.
const SHARED_RATE_LIMIT_TTL_MS = 10 * 60 * 1000;

// Explicit quota wording. A 4xx rejection (or a status-less retry error)
// latches a model only when the body actually says quota/limit: the proxy
// relays every terminal upstream error with a generic `upstream_error`
// envelope, and latching on that turns a bad request or a protocol miss into
// a 12h quota exclusion.
const QUOTA_BODY_RE =
  /rate\s*limit|too many requests|quota|exhaust|out of (?:credits|quota|capacity)|daily\s*limit|usage\s*limit/i;

// Empty wallet, not a rejected key. Zen and Go answer HTTP 401 with
// `{"error":"Insufficient balance"}` when the account cannot pay for the
// request; the credential itself is fine. Kept narrower than QUOTA_BODY_RE so
// a 401 that merely mentions quota still stays an auth latch (see
// classifyFreeExhaustion and core/failover.js).
const BALANCE_EXHAUSTED_RE =
  /insufficient\s+(?:balance|credits?|funds)|(?:credit|account|wallet)\s+balance\s+(?:is\s+)?(?:too\s+low|insufficient|exhausted|empty|zero)|no\s+(?:credits?|funds)\s+(?:remaining|left)|out\s+of\s+(?:credits?|funds)/i;

// 5xx hint for statuses that are not quota-spent by themselves (503/529
// overload with no explicit wording still reads as an upstream failure).
const UPSTREAM_ERROR_BODY_RE = /upstream (?:provider|error)/i;

// Body fingerprints for statuses that are not quota-spent by themselves
// (400/403-style rejections, 503/529 overload with a quota note, ...).
const EXHAUST_BODY_RE = new RegExp(
  `${QUOTA_BODY_RE.source}|${UPSTREAM_ERROR_BODY_RE.source}`,
  'i',
);

// Explicit vendor wording for transient rate limiting. This is matched
// separately so it also counts when it arrives with an unexpected failure
// status.
const RATE_LIMIT_MESSAGE_RE = /rate\s*limit\s*exceeded\.?\s*please\s+try\s+again\s+later\.?/i;
const RATE_LIMIT_BODY_RE = /rate\s*limit|too many requests/i;

// Upstream "model is unavailable" (e.g. `Upstream request failed: Model is
// unavailable.`): Zen reports a removed/rotated free model as a 5xx
// server_error with no quota wording, so the generic fingerprints miss it.
// Treat it as exhaustion on any failure status — the per-model latch then
// prefers `go` for that task and the session retries once.
const UNAVAILABLE_MODEL_RE = /model\s+is\s+unavailable/i;
const ACCESS_DISABLED_RE = /model\s+access\s+is\s+disabled|access\s+is\s+disabled/i;
const MODEL_UNAVAILABLE_RE = /model\s+unavailable/i;

// Removed/deprecated models (e.g. `Model exo-free has been deprecated.`):
// Zen answers a rotated-out model as a status-less InvalidRequest with
// neither quota wording nor "unavailable", so the generic fingerprints
// miss it too. Retrying the same model can never succeed — treat it as
// exhaustion on any failure status so the latch prefers `go` and the
// session retries once on the paid side.
const DEPRECATED_MODEL_RE = /has\s+been\s+deprecated|is\s+deprecated|model\s+has\s+been\s+(removed|retired|discontinued)|no\s+longer\s+(available|supported)/i;

// Local catalog miss (OpenCode `ModelNotFoundError`, or
// `Model unavailable: <provider>/<model>` from a host's small-model call):
// the ref is NOT in the runtime's provider catalog, so retrying it can never
// succeed. This is deliberately separate from the upstream "Model is
// unavailable." wording above — a rotated free model still latches — so a
// catalog miss never triggers a 12h quota latch. The shapes are narrow:
// the local error names a provider/model ref or carries the tagged type.
const MODEL_MISSING_RE =
  /modelnotfounderror|model\s+unavailable\s*:\s*[\w.-]+\/[\w.-]+|model\s+not\s+found|no\s+such\s+model|model\s+.*?does\s+not\s+exist/i;

// Wrong-wire-protocol dispatch (e.g. `ModelProtocolUnsupported` / "Model
// does not support this protocol."): the virtual entry's catalog `api`
// missed the pick's protocol, so the driver sent chat/completions to a
// responses-only model (or vice versa). This is NOT quota exhaustion —
// it must never latch — but a virtual session can recover by re-syncing
// the virtual `api` to the pick's protocol and retrying once.
//
// A wrong-route 404 is the same failure with less wording: the driver
// pinned the session route before the per-turn re-point landed (first-turn
// race, title/warming aux request, or a pick with no known endpoint token
// such as a per-model Gemini route), so Zen answers `Provider request
// failed with HTTP 404` with no model wording at all. On a virtual session
// a 404 is virtually always routing, never quota — treat a 404 that
// arrives with any model/provider/endpoint context as a mismatch so the
// session re-syncs and retries once instead of sticking on a dead route.
const PROTOCOL_MISMATCH_RE =
  /model\s+does\s+not\s+support\s+this\s+protocol|modelprotocolunsupported|provider request failed with http 404|no such model|model .* does not exist|is a decisions? model and cannot be used with the .* endpoint|cannot be used with the .*chat\/completions.*endpoint|use the \/?(?:api\/)?v\d+\/decisions endpoint instead/i;

// A bare "HTTP 404" only counts with model-routing context — otherwise every
// unrelated 404 (missing message fetch, bad URL) would look like a model
// route miss. The haystack already flattens nested retry-hook shapes, so a
// status-less send-time failure carrying the 404 in its message still hits.
const BARE_404_RE = /(^|\D)404(\D|$)/;
const ROUTE_CONTEXT_RE = /model|provider|endpoint|protocol|route|no such/i;

// Model refusal / content-filter rejection. Providers surface this in
// several shapes: a `content_filter` finish/stop reason, a `refusal` content
// part or message field, a `content_policy` error code, or the host's
// "Additional refusal evidence may be unavailable or omitted" note. It is
// NOT quota and must never latch: another chain candidate (different
// provider/policy) may answer the same prompt. Deliberately structural
// tokens only — a successful answer merely discussing refusals in prose
// must not match.
const REFUSAL_RE =
  /content[_\-\s]?filter|content[_\-\s]?policy|["']?refusal["']?\s*:|(?:finish|stop)_reason["']?\s*:\s*["']?refusal|["']type["']?\s*:\s*["']refusal|refusal\s+evidence|model\s+refused|request\s+refused/i;

// Upstream request-shape validation failure (e.g. Zen answering HTTP 400
// `provider.invalid-request`: "[validation_error] Validation failed:
// input/5/output: must be string; input/5/output: must be array"). The
// rejected history item is provider/protocol-specific — a failover that
// re-shapes the request for another endpoint may accept it — so it retries
// on the next candidate but NEVER latches quota: the same history would
// otherwise poison a healthy model for 12h. Generic malformed-payload 400s
// without validation/invalid-request wording stay unclassified.
const INVALID_REQUEST_RE =
  /provider\.invalid-request|invalidrequest|validation_error|validation\s+failed|input\/\d+\/\w+[^\n]{0,80}must\s+be\s+(?:string|array|object)/i;

// Truncated/malformed provider stream (the host's
// `provider.invalid-output`: "OpenAI Chat stream ended without
// finish_reason", or a stream that closed with no terminal event). The
// upstream answered HTTP 200 then died mid-stream — that says nothing
// about quota or the model being dead, only that THIS candidate's stream
// cannot complete the turn, so it retries on the next chain candidate
// and never latches. Structural tokens only (error type / the SDK's
// fixed wording), never a prose match.
const INVALID_OUTPUT_RE =
  /provider\.invalid-output|invalidprovideroutput|stream\s+ended\s+without\s+(?:finish_reason|a\s+terminal\s+event)|ended\s+without\s+finish_reason/i;

/**
 * True when a failure is a wire-protocol mismatch rather than a model
 * error. Accepts the retry-hook error shape (`{ type, message, status }`),
 * a bare string, or a status/body pair. The send-time failure arrives
 * nested (`{ type: 'error', error: { type: 'ModelProtocolUnsupported',
 * message } }`), so known wrapper keys are searched recursively.
 * Never throws.
 */
function mismatchHaystack(error, bodyText) {
  const parts = [];
  const seen = new Set();
  function push(v, depth) {
    if (v === undefined || v === null || depth > 4) return;
    if (typeof v === 'string') {
      parts.push(v);
      return;
    }
    if (typeof v === 'number') {
      parts.push(String(v));
      return;
    }
    if (typeof v !== 'object') return;
    if (seen.has(v)) return;
    seen.add(v);
    for (const k of [
      'type',
      'code',
      'message',
      'error',
      'data',
      'cause',
      'details',
      'detail',
      'response',
      'body',
      'text',
    ]) {
      if (v[k] !== undefined) push(v[k], depth + 1);
    }
    if (depth === 0) {
      try {
        parts.push(JSON.stringify(v));
      } catch {
        // circular shape: the collected keys above are enough
      }
    }
  }
  push(error, 0);
  if (bodyText !== undefined && bodyText !== null) parts.push(String(bodyText));
  return parts.join(' ');
}

/**
 * True when a failure says the model ref itself is absent from the runtime
 * catalog — not quota, not a wire-protocol miss. Accepts the same nested
 * shapes as `isProtocolMismatch`; never throws.
 */
function classifyModelMissing(error, bodyText) {
  try {
    return MODEL_MISSING_RE.test(mismatchHaystack(error, bodyText));
  } catch {
    return false;
  }
}

/**
 * True when a failure is a model refusal / content-filter rejection.
 * Accepts the same nested shapes as `isProtocolMismatch`; never throws.
 */
function isRefusal(error, bodyText) {
  try {
    return REFUSAL_RE.test(mismatchHaystack(error, bodyText));
  } catch {
    return false;
  }
}

// OpenCode 2.5.1 finishes structured refusals as an explicit content-filter
// result. Below that floor (or with no version reported) the explicit branch
// stays disabled and the inferred `isRefusal` fallback above runs instead —
// the same unknown-version convention as the 2.4.4 hook-response floor.
const EXPLICIT_REFUSAL_FLOOR = '2.5.1';

function versionAtLeast(version, floor) {
  const parse = (value) =>
    String(value ?? '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .slice(0, 3)
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const actual = parse(version);
  const minimum = parse(floor);
  for (let i = 0; i < minimum.length; i += 1) {
    const have = actual[i] ?? 0;
    if (have !== minimum[i]) return have > minimum[i];
  }
  return true;
}

function explicitRefusalCapable(version) {
  return versionAtLeast(version, EXPLICIT_REFUSAL_FLOOR);
}

// Structural-only explicit refusal detection: a content-filter/refusal finish
// reason, a non-null refusal field/part, or a content_filter/content_policy
// error code on a PARSED payload. Prose never counts — the host's "Additional
// refusal evidence may be unavailable or omitted" note, `"refusal": null`, and
// ordinary text discussing refusals are all non-matches — and no evidence text
// is required, so an omitted-evidence finish still matches. Never throws.
function isExplicitRefusal(error, bodyText) {
  try {
    const roots = [];
    if (error && typeof error === 'object') roots.push(error);
    if (typeof bodyText === 'string' && bodyText.trim()) {
      try {
        roots.push(JSON.parse(bodyText));
      } catch {
        // not JSON: no structural signal to read
      }
    } else if (bodyText && typeof bodyText === 'object') {
      roots.push(bodyText);
    }
    const seen = new Set();
    const walk = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 5 || seen.has(value)) return false;
      seen.add(value);
      for (const [key, v] of Object.entries(value)) {
        const lk = key.toLowerCase();
        if (
          (lk === 'finish_reason' || lk === 'finishreason' || lk === 'stop_reason' || lk === 'stopreason') &&
          typeof v === 'string' &&
          /^(content[_\- ]?filter|refusal)$/i.test(v.trim())
        ) {
          return true;
        }
        if (
          lk === 'type' &&
          typeof v === 'string' &&
          /^(refusal|content[_\- ]?filter|content[_\- ]?policy)$/i.test(v.trim())
        ) {
          return true;
        }
        if (lk === 'code' && typeof v === 'string' && /^(content[_\- ]?filter|content[_\- ]?policy)$/i.test(v.trim())) {
          return true;
        }
        if (lk === 'refusal' && v !== null && v !== undefined && v !== false && !(typeof v === 'string' && !v.trim())) {
          return true;
        }
        if (v && typeof v === 'object' && walk(v, depth + 1)) return true;
      }
      return false;
    };
    return roots.some((root) => walk(root, 0));
  } catch {
    return false;
  }
}

/**
 * True when an upstream failure is a request-shape validation rejection
 * (`provider.invalid-request` / `validation_error`). Accepts the same
 * nested shapes; never throws.
 */
function isInvalidRequest(error, bodyText) {
  try {
    return INVALID_REQUEST_RE.test(mismatchHaystack(error, bodyText));
  } catch {
    return false;
  }
}

/**
 * True when a failure is a truncated provider stream (`provider.invalid-output`:
 * the 200 stream ended without a finish reason / terminal event). Accepts the
 * same nested shapes as `isProtocolMismatch`; never throws.
 */
function isInvalidOutput(error, bodyText) {
  try {
    return INVALID_OUTPUT_RE.test(mismatchHaystack(error, bodyText));
  } catch {
    return false;
  }
}

function isProtocolMismatch(error, bodyText) {
  try {
    if (typeof error === 'string') {
      const text = bodyText === undefined ? error : `${error} ${bodyText ?? ''}`;
      if (PROTOCOL_MISMATCH_RE.test(text)) return true;
      return BARE_404_RE.test(text) && ROUTE_CONTEXT_RE.test(text);
    }
    if (!error || typeof error !== 'object') {
      const text = String(bodyText ?? '');
      if (PROTOCOL_MISMATCH_RE.test(text)) return true;
      return BARE_404_RE.test(text) && ROUTE_CONTEXT_RE.test(text);
    }
    const hay = mismatchHaystack(error, bodyText);
    if (PROTOCOL_MISMATCH_RE.test(hay)) return true;
    return BARE_404_RE.test(hay) && ROUTE_CONTEXT_RE.test(hay);
  } catch {
    return false;
  }
}

/**
 * Classify a failed model response: does it signal free-quota exhaustion?
 * Accepts a status-less value (0/NaN, e.g. a retry error object with only
 * a message) and falls back to the body text alone in that case.
 */
function classifyFreeExhaustion(status, bodyText) {
  const s = Number(status);
  const text = String(bodyText ?? '');
  const failure = !Number.isFinite(s) || s <= 0 || s >= 400;
  if (!failure) return false;
  // An empty wallet is a spend condition, not a rejected credential:
  // Zen/Go answer 401 with "Insufficient balance". Latch it as a limit
  // (the failover table reads this as paid-limit / free-exhausted).
  if (BALANCE_EXHAUSTED_RE.test(text)) return true;
  // Any other 401 is an auth rejection first: `core/failover.js` classifies
  // it as `auth` before any quota/refusal wording, so a 401 body that
  // happens to mention quota, an unavailable model or disabled access must
  // not open a quota latch here either (a rejected key is not spent quota,
  // and the auth latch already covers it).
  if (Number.isFinite(s) && s === 401) return false;
  if (RATE_LIMIT_MESSAGE_RE.test(text)) return true;
  if (UNAVAILABLE_MODEL_RE.test(text)) return true;
  if (ACCESS_DISABLED_RE.test(text)) return true;
  if (MODEL_UNAVAILABLE_RE.test(text)) return true;
  if (DEPRECATED_MODEL_RE.test(text)) return true;
  if (!Number.isFinite(s) || s <= 0) return QUOTA_BODY_RE.test(text);
  if (s === 402 || s === 429) return true;
  if (s < 500) return QUOTA_BODY_RE.test(text);
  // 503/529 only with quota wording: bare overload is transient.
  if (s === 503 || s === 529) return EXHAUST_BODY_RE.test(text);
  return false;
}

/**
 * Distinguish transient rate limiting from spent quota. Both switch away
 * from free; only their latch windows differ.
 */
function isRateLimitSignal(status, bodyText) {
  const s = Number(status);
  const text = String(bodyText ?? '');
  if (!Number.isFinite(s) || s <= 0) {
    return RATE_LIMIT_BODY_RE.test(text) || RATE_LIMIT_MESSAGE_RE.test(text);
  }
  if (s < 400) return false;
  return s === 429 || RATE_LIMIT_BODY_RE.test(text) || RATE_LIMIT_MESSAGE_RE.test(text);
}

/**
 * Classify a failed model response as `{ exhausted, rateLimited }`.
 * The exact vendor message "Rate limit exceeded. Please try again later."
 * is always treated as transient rate limiting when it accompanies a
 * failure.
 */
function classifyFreeFailure(status, bodyText) {
  const exhausted = classifyFreeExhaustion(status, bodyText);
  if (!exhausted) return { exhausted: false, rateLimited: false };
  return { exhausted: true, rateLimited: isRateLimitSignal(status, bodyText) };
}

// Free-tier soft-error latch freshness: `at` is the FIRST detection and
// `until` is the kind-specific deadline stored by the writer (spent quota
// uses 12h; transient rate limiting uses 1h). Fresh => that model's free
// side is known to be unavailable and consumers must prefer `go` for it;
// after `until` the latch clears and the next real failure may register
// again. `now` is injectable for tests; defaults to Date.now() so the
// status bundle (browser) works unchanged.
function freeQuotaFresh(entry, now) {
  if (!isObject(entry)) return false;
  const at = Number(entry.at);
  const until = Number(entry.until);
  if (!Number.isFinite(at) || !Number.isFinite(until) || until <= at) return false;
  return until > (now === undefined ? Date.now() : now);
}

// Normalize a `free-quota.json` payload into per-model latch entries.
// The latch is PER MODEL, keyed by `"provider/model"`; the key `'*'` is
// the legacy global latch (a v1 entry written without a model) and
// applies to every free model. Both shapes are understood:
// - v1 `{ version: 1, at, until, kind, model, detail, updatedAt }`
//   -> one entry keyed by `model` (or `'*'` when the model is unknown),
// - v2 `{ version: 2, models: { "<key>": { at, until, kind, ... } } }`.
// Returns `[{ key, model, at, until, kind, detail, triggerRef, updatedAt }]`; an
// unusable payload reads as `[]`. `triggerRef` is the optional concrete ref
// that tripped a shared rate-limit latch, stored apart from `detail` so it
// survives message formatting and truncation. Pure (browser-safe), never throws.
function latchEntries(raw) {
  if (!isObject(raw)) return [];
  const out = [];
  const triggerRefOf = (e) => typeof e.triggerRef === 'string' && e.triggerRef.trim()
    ? e.triggerRef.trim()
    : null;
  if (isObject(raw.models)) {
    const keys = Object.keys(raw.models);
    for (let i = 0; i < keys.length; i++) {
      const key = String(keys[i]).trim();
      const e = raw.models[keys[i]];
      if (!key || !isObject(e)) continue;
      out.push({
        key,
        model: key === '*' ? null : key,
        at: e.at,
        until: e.until,
        kind: e.kind,
        detail: e.detail,
        triggerRef: triggerRefOf(e),
        updatedAt: e.updatedAt,
      });
    }
    return out;
  }
  if (raw.at !== undefined || raw.until !== undefined) {
    const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : '*';
    out.push({
      key: model,
      model: model === '*' ? null : model,
      at: raw.at,
      until: raw.until,
      kind: raw.kind,
      detail: raw.detail,
      triggerRef: triggerRefOf(raw),
      updatedAt: raw.updatedAt,
    });
  }
  return out;
}

// Does the latch entry `key` apply to `model` ("provider/model", bare id
// tolerated)? `'*'` is the legacy global latch (applies to everything);
// otherwise exact match, with a lenient suffix match so a bare model id
// and its `"provider/id"` form hit the same entry.
function latchKeyApplies(key, model) {
  const k = String(key ?? '').trim();
  const s = String(model ?? '').trim();
  if (!k || !s) return false;
  if (k === '*') return true;
  return k === s || k.endsWith('/' + s) || s.endsWith('/' + k);
}

// Build a per-model latch predicate from a fresh-entry list (see
// `latchEntries` + `freeQuotaFresh`). Returns `(model) => bool`: true
// while that model (or the legacy global `'*'` entry) is latched.
function latchPredicate(freshEntries) {
  const list = Array.isArray(freshEntries) ? freshEntries : [];
  return (model) => {
    for (let i = 0; i < list.length; i++) {
      if (latchKeyApplies(list[i].key, model)) return true;
    }
    return false;
  };
}

/**
 * True when `ref` is a FREE-side model. Accepts Model.Ref
 * (`{ providerID, id }`) and splitModelRef shapes
 * (`{ providerID, modelID }`). Match order: any configured `free`
 * entry wins; a configured `go` entry means paid (never latch a paid
 * pick); otherwise the Zen `-free` suffix is the fallback — models like
 * `big-pickle` do not carry it, which is why the table match is
 * preferred whenever the cache exists.
 */
function isFreeModelRef(ref, modelTable) {
  if (!ref || typeof ref !== 'object') return false;
  const providerID = String(ref.providerID ?? '');
  const id = String(ref.id ?? ref.modelID ?? '');
  if (!id) return false;
  const key = providerID ? `${providerID}/${id}` : id;
  const hit = (v) => {
    const s = String(v ?? '').trim();
    return s === key || s === id;
  };
  if (modelTable && typeof modelTable === 'object') {
    const entries = Object.values(modelTable).filter((e) => e && typeof e === 'object');
    if (entries.some((e) => hit(e.free))) return true;
    if (entries.some((e) => hit(e.go))) return false;
  }
  return /-free$/i.test(id);
}

module.exports = {
  FREE_QUOTA_TTL_MS,
  FREE_RATE_LIMIT_TTL_MS,
  SHARED_RATE_LIMIT_TTL_MS,
  QUOTA_BODY_RE,
  BALANCE_EXHAUSTED_RE,
  UPSTREAM_ERROR_BODY_RE,
  EXHAUST_BODY_RE,
  RATE_LIMIT_BODY_RE,
  RATE_LIMIT_MESSAGE_RE,
  UNAVAILABLE_MODEL_RE,
  ACCESS_DISABLED_RE,
  MODEL_UNAVAILABLE_RE,
  DEPRECATED_MODEL_RE,
  MODEL_MISSING_RE,
  PROTOCOL_MISMATCH_RE,
  REFUSAL_RE,
  INVALID_REQUEST_RE,
  INVALID_OUTPUT_RE,
  mismatchHaystack,
  classifyModelMissing,
  isProtocolMismatch,
  isRefusal,
  isExplicitRefusal,
  EXPLICIT_REFUSAL_FLOOR,
  explicitRefusalCapable,
  isInvalidRequest,
  isInvalidOutput,
  classifyFreeExhaustion,
  classifyFreeFailure,
  isRateLimitSignal,
  isFreeModelRef,
  freeQuotaFresh,
  latchEntries,
  latchKeyApplies,
  latchPredicate,
};
