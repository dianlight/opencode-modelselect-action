'use strict';

/**
 * Unified failover decision table — shared pure decision core.
 *
 * Consumed by plugin/src/v2.js (http.request, http.response, retry hooks)
 * and the stateless proxy path. Classifies a failure into a single
 * decision object so hook-local classification drift cannot occur.
 *
 *   kind: 'catalog-miss' | 'protocol-mismatch' | 'rate-limit' |
 *         'free-exhausted' | 'paid-limit' | 'auth' | 'refusal' |
 *         'invalid-request' | 'invalid-output' | 'transport' | 'unknown' |
 *         'intercept' | 'intercept-declined' | 'intercept-error'
 *   latch: { kind, ttlMs, perModel } | null
 *   retry: boolean
 *   refreshAvailability: boolean
 *   reResolve: boolean
 *   report: { level, cause } | null
 *   terminal: boolean
 *   refusalSource: 'explicit' | 'inferred' | null (refusal decisions only)
 *
 * `decideIntercept` adds the hook-response outcome to the same table:
 *   kind: 'intercept' | 'intercept-declined' | 'intercept-error'
 *   terminal: true only for a hook-provided answer
 *
 * Nothing here performs effects; callers apply them.
 */

const {
  classifyModelMissing,
  isProtocolMismatch,
  classifyFreeFailure,
  isRateLimitSignal,
  mismatchHaystack,
  isRefusal,
  isExplicitRefusal,
  explicitRefusalCapable,
  isInvalidRequest,
  isInvalidOutput,
  BALANCE_EXHAUSTED_RE,
  SHARED_RATE_LIMIT_TTL_MS,
} = require('./free-quota');

const FREE_QUOTA_TTL_MS = 12 * 60 * 60 * 1000;
const FREE_RATE_LIMIT_TTL_MS = 60 * 60 * 1000;

function decideFailover(input = {}) {
  // Hook-response interception is part of the same shared table. When an
  // explicit `outcome` (answer / decline / error) is supplied, classify it
  // through `decideIntercept` instead of failure classification.
  if (input.outcome != null) return decideIntercept(input);

  const status = input.status != null ? Number(input.status) : null;
  const bodyText = input.bodyText != null ? String(input.bodyText) : '';
  const error = input.error != null ? input.error : null;
  const hay = mismatchHaystack(error, bodyText);
  const isFree = Boolean(input.isFree);
  const isVirtual = input.isVirtual !== false;

  // 1. catalog miss — highest priority, never latches.
  const catalogMiss =
    classifyModelMissing(error, bodyText) ||
    (error == null && classifyModelMissing(bodyText, ''));

  if (catalogMiss) {
    return {
      kind: 'catalog-miss',
      latch: null,
      retry: true,
      refreshAvailability: true,
      reResolve: true,
      report: { level: 'info', cause: 'catalog-miss' },
      terminal: false,
    };
  }

  // 2. protocol mismatch — never latches.
  if (isProtocolMismatch(error != null ? error : bodyText, bodyText)) {
    return {
      kind: 'protocol-mismatch',
      latch: null,
      retry: true,
      refreshAvailability: false,
      reResolve: true,
      report: { level: 'info', cause: 'protocol-mismatch' },
      terminal: false,
    };
  }

  // 3. auth rejection — 401. Its own latch kind: a rejected key is not a
  // paid-side limit, and the status view must not call it one.
  // Exception: providers also answer 401 for an EMPTY WALLET
  // ("Insufficient balance" from Zen/Go). The credential is fine there, so
  // that body falls through to the quota classification below
  // (paid-limit / free-exhausted) instead of latching as auth.
  if (status === 401 && !BALANCE_EXHAUSTED_RE.test(hay)) {
    return {
      kind: 'auth',
      latch: { kind: 'auth', ttlMs: FREE_RATE_LIMIT_TTL_MS, perModel: true },
      retry: true,
      refreshAvailability: true,
      reResolve: true,
      report: { level: 'warning', cause: 'auth' },
      terminal: false,
    };
  }

  // 3b. model refusal / content-filter — never latches: this model's
  // policy refused, another candidate's may not. Checked before quota so a
  // refusal body that mentions a limit cannot latch a healthy model.
  // Explicit (OpenCode >=2.5.1 content-filter result, or a caller-asserted
  // `explicitRefusal`) is authoritative and needs no evidence text. The
  // inferred regex fallback runs only below that floor / for an unknown
  // version, so ordinary prose on a 2.5.1+ server never classifies here.
  const refusalTarget = error != null ? error : bodyText;
  const explicitCapable = explicitRefusalCapable(input.serverVersion);
  const refusalSource =
    input.explicitRefusal === true || (explicitCapable && isExplicitRefusal(refusalTarget, bodyText))
      ? 'explicit'
      : !explicitCapable && isRefusal(refusalTarget, bodyText)
        ? 'inferred'
        : null;
  if (refusalSource) {
    return {
      kind: 'refusal',
      latch: null,
      retry: true,
      refreshAvailability: false,
      reResolve: true,
      report: { level: 'warning', cause: 'refusal' },
      refusalSource,
      terminal: false,
    };
  }

  // 4. free-quota / rate-limit classification. Include error haystack so
  // nested retry-hook messages (e.g. "exceeded your quota") are classified.
  const freeOutcome = classifyFreeFailure(status, hay);
  if (freeOutcome.exhausted) {
    const rateLimited = freeOutcome.rateLimited || isRateLimitSignal(status, hay);
    // A 429 is the account's shared free-tier backoff, not this model's
    // quota: one global entry, short window.
    const ttlMs = rateLimited ? SHARED_RATE_LIMIT_TTL_MS : FREE_QUOTA_TTL_MS;
    if (isFree) {
      return {
        kind: rateLimited ? 'rate-limit' : 'free-exhausted',
        latch: { kind: rateLimited ? 'rate-limit' : 'free-exhausted', ttlMs, perModel: !rateLimited },
        retry: true,
        refreshAvailability: true,
        reResolve: true,
        report: { level: 'warning', cause: rateLimited ? 'rate-limit' : 'free-exhausted' },
        terminal: false,
      };
    }
    // paid/external ref failing with quota/rate signal -> paid-limit
    return {
      kind: 'paid-limit',
      latch: { kind: 'paid-limit', ttlMs, perModel: true },
      retry: true,
      refreshAvailability: true,
      reResolve: true,
      report: { level: 'warning', cause: 'paid-limit' },
      terminal: false,
    };
  }

  // 4b. upstream request-shape validation (`provider.invalid-request`,
  // e.g. "input/5/output: must be string") — never latches. Checked AFTER
  // quota so a deprecated-model InvalidRequest (which the quota classifier
  // treats as exhaustion) keeps its latch. Another candidate re-shapes the
  // request for its own endpoint and may accept the same history.
  if (isInvalidRequest(error != null ? error : bodyText, bodyText)) {
    return {
      kind: 'invalid-request',
      latch: null,
      retry: true,
      refreshAvailability: false,
      reResolve: true,
      report: { level: 'warning', cause: 'invalid-request' },
      terminal: false,
    };
  }

  // 4c. truncated provider stream (`provider.invalid-output`: "OpenAI Chat
  // stream ended without finish_reason") — never latches. The upstream
  // answered 200 then died mid-stream; the next candidate's stream may
  // complete the same turn. Checked after quota/invalid-request so a
  // quota-worded body keeps its latch.
  if (isInvalidOutput(error != null ? error : bodyText, bodyText)) {
    return {
      kind: 'invalid-output',
      latch: null,
      retry: true,
      refreshAvailability: false,
      reResolve: true,
      report: { level: 'warning', cause: 'invalid-output' },
      terminal: false,
    };
  }

  // 5. transport / 5xx without quota wording.
  if (status != null && status >= 500) {
    return {
      kind: 'transport',
      latch: null,
      retry: true,
      refreshAvailability: true,
      reResolve: true,
      report: { level: 'warning', cause: 'transport' },
      terminal: false,
    };
  }

  // 6. unknown upstream/model error — fail over, never latch, never block.
  // The cause is unclassified (it may be model- or endpoint-specific), so the
  // chain must keep moving and the failure must be reported clearly; only an
  // exhausted chain surfaces the last real error. No latch: we do not know it
  // is a dead/quota model.
  return {
    kind: 'unknown',
    latch: null,
    retry: true,
    refreshAvailability: false,
    reResolve: true,
    report: { level: 'warning', cause: 'unknown' },
    terminal: false,
  };
}

/**
 * Hook-response outcome — the `session.http.request` response branch.
 *
 *   answer:   a hook set `event.response`; OpenCode uses it as the model
 *             answer. Terminal for this request: no dispatch, no retry.
 *   decline:  no response was set; the normal routing table decides.
 *   error:    a response field was set but is not a usable Response; do not
 *             start upstream transport, report the outcome, no retry.
 *
 * As with `decideFailover`, this is pure: callers apply the effects.
 */
function decideIntercept(input = {}) {
  const outcome = String(input.outcome ?? '').trim().toLowerCase();
  if (outcome === 'answer') {
    return {
      kind: 'intercept',
      latch: null,
      retry: false,
      refreshAvailability: false,
      reResolve: false,
      report: { level: 'info', cause: 'intercept' },
      terminal: true,
    };
  }
  if (outcome === 'error') {
    return {
      kind: 'intercept-error',
      latch: null,
      retry: false,
      refreshAvailability: false,
      reResolve: false,
      report: { level: 'warning', cause: 'intercept-error' },
      terminal: false,
    };
  }
  return {
    kind: 'intercept-declined',
    latch: null,
    retry: false,
    refreshAvailability: false,
    reResolve: false,
    report: null,
    terminal: false,
  };
}

// A host-visible stream error (`error:<type>`, or its classified form
// `invalid-output`) or a bare `unavailable` names a symptom, not a cause.
// Reasons the table classified (auth, paid-limit, rate-limited, exhausted,
// catalog-miss) are more specific — and a fresh latch cause (429/401 the
// proxy hid behind the stream error) still wins over the symptom.
function isGenericFailureReason(reason) {
  const s = String(reason ?? '');
  return !s || s === 'unavailable' || s === 'invalid-output' || s.startsWith('error:');
}

// Merge two observations of the SAME model: a generic symptom never replaces
// an already classified cause; otherwise the latest observation wins.
function mergeFailureReason(prev, next) {
  const p = prev == null ? null : String(prev);
  const n = String(next ?? 'unavailable');
  if (p && isGenericFailureReason(n) && !isGenericFailureReason(p)) return p;
  return n;
}

module.exports = { decideFailover, decideIntercept, isGenericFailureReason, mergeFailureReason };
module.exports.default = module.exports;