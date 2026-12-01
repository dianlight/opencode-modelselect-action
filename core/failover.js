'use strict';

/**
 * Unified failover decision table — shared pure decision core.
 *
 * Consumed by plugin/src/v2.js (http.request, http.response, retry hooks)
 * and the stateless proxy path. Classifies a failure into a single
 * decision object so hook-local classification drift cannot occur.
 *
 *   kind: 'catalog-miss' | 'protocol-mismatch' | 'rate-limit' |
 *         'free-exhausted' | 'paid-limit' | 'auth' | 'transport' | 'unknown'
 *   latch: { kind, ttlMs, perModel } | null
 *   retry: boolean
 *   refreshAvailability: boolean
 *   reResolve: boolean
 *   report: { level, cause } | null
 *   terminal: boolean
 *
 * Nothing here performs effects; callers apply them.
 */

const {
  classifyModelMissing,
  isProtocolMismatch,
  classifyFreeFailure,
  isRateLimitSignal,
  mismatchHaystack,
} = require('./free-quota');

const FREE_QUOTA_TTL_MS = 12 * 60 * 60 * 1000;
const FREE_RATE_LIMIT_TTL_MS = 60 * 60 * 1000;

function decideFailover(input = {}) {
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

  // 3. auth rejection — 401.
  if (status === 401) {
    return {
      kind: 'auth',
      latch: { kind: 'paid-limit', ttlMs: FREE_RATE_LIMIT_TTL_MS, perModel: true },
      retry: true,
      refreshAvailability: true,
      reResolve: true,
      report: { level: 'warning', cause: 'auth' },
      terminal: false,
    };
  }

  // 4. free-quota / rate-limit classification. Include error haystack so
  // nested retry-hook messages (e.g. "exceeded your quota") are classified.
  const freeOutcome = classifyFreeFailure(status, hay);
  if (freeOutcome.exhausted) {
    const rateLimited = freeOutcome.rateLimited || isRateLimitSignal(status, hay);
    const ttlMs = rateLimited ? FREE_RATE_LIMIT_TTL_MS : FREE_QUOTA_TTL_MS;
    if (isFree) {
      return {
        kind: rateLimited ? 'rate-limit' : 'free-exhausted',
        latch: { kind: rateLimited ? 'rate-limit' : 'free-exhausted', ttlMs, perModel: true },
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

  // 6. unknown — still allow one retry by default but mark terminal-ish.
  return {
    kind: 'unknown',
    latch: null,
    retry: Boolean(input.allowRetry),
    refreshAvailability: false,
    reResolve: Boolean(input.allowRetry),
    report: { level: 'info', cause: 'unknown' },
    terminal: !input.allowRetry,
  };
}

module.exports = { decideFailover };
module.exports.default = module.exports;