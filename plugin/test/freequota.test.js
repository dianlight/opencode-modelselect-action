'use strict';

/**
 * Free-tier soft-error latch (`src/shared/freequota.js`) + the pure
 * constants it reuses from the routing core: exhaustion fingerprints
 * (mirroring github-action's classifyFreeProbe), free-model detection,
 * and the first-detection mark/read semantics — a new check is only
 * allowed after the selected window expires. Spent quota uses 12h;
 * transient rate limiting uses 1h.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  FREE_QUOTA_BASENAME,
  FREE_RATE_LIMIT_TTL_MS,
  PAID_LIMIT_TTL_MS,
  RATE_LIMIT_MESSAGE_RE,
  UNAVAILABLE_MODEL_RE,
  ACCESS_DISABLED_RE,
  MODEL_UNAVAILABLE_RE,
  DEPRECATED_MODEL_RE,
  PROTOCOL_MISMATCH_RE,
  mismatchHaystack,
  isProtocolMismatch,
  classifyFreeExhaustion,
  classifyFreeFailure,
  isFreeModelRef,
  isFreeQuotaFresh,
  markFreeQuota,
  readFreeQuota,
  readModelTable,
  clearModelTableCache,
} = require('../src/shared/freequota');
const { FREE_QUOTA_FILE, FREE_QUOTA_TTL_MS, freeQuotaFresh } = require('../src/shared/routing');
const { SHARED_RATE_LIMIT_TTL_MS } = require('../src/shared/core/free-quota');
const { decideFailover } = require('../src/shared/core/failover');

function tempCache(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('classifyFreeExhaustion', () => {
  it('treats 402/429 as exhaustion on status alone', () => {
    assert.equal(classifyFreeExhaustion(402, ''), true);
    assert.equal(classifyFreeExhaustion(429, ''), true);
    assert.equal(classifyFreeExhaustion(429, 'internal server detail'), true);
  });

  it('accepts quota wording in other4xx and in 503/529 bodies', () => {
    assert.equal(classifyFreeExhaustion(403, 'You have exceeded your quota'), true);
    assert.equal(classifyFreeExhaustion(400, 'rate limit hit'), true);
    assert.equal(classifyFreeExhaustion(503, 'too many requests'), true);
    assert.equal(classifyFreeExhaustion(529, 'upstream provider error'), true);
  });

  it('does not latch a 4xx on the generic upstream-error fingerprint', () => {
    // The proxy wraps every terminal upstream error as `upstream_error`; a
    // bad request or a protocol miss is not spent quota.
    assert.equal(classifyFreeExhaustion(400, 'upstream error'), false);
    assert.equal(
      classifyFreeExhaustion(400, 'Upstream request failed: [400] Input required: specify "prompt" or "messages"'),
      false,
    );
    assert.equal(classifyFreeExhaustion(403, 'upstream provider error'), false);
    assert.equal(classifyFreeExhaustion(null, 'upstream error'), false);
    // 5xx keeps the upstream-failure hint, and explicit quota wording still
    // latches on any failure status.
    assert.equal(classifyFreeExhaustion(529, 'upstream provider error'), true);
    assert.equal(classifyFreeExhaustion(400, 'usage limit reached'), true);
  });

  it('falls back to the body when no status is known', () => {
    assert.equal(classifyFreeExhaustion(null, 'too many requests'), true);
    assert.equal(classifyFreeExhaustion(0, 'usage limit reached'), true);
    assert.equal(classifyFreeExhaustion(undefined, ''), false);
  });

  it('rejects success, auth, transient overload and plain failures', () => {
    assert.equal(classifyFreeExhaustion(200, 'quota quota quota'), false);
    assert.equal(classifyFreeExhaustion(401, 'quota exceeded'), false); // auth, never quota
    assert.equal(classifyFreeExhaustion(503, 'upstream overloaded'), false); // bare overload is transient
    assert.equal(classifyFreeExhaustion(500, 'rate limit'), false);
    assert.equal(classifyFreeExhaustion(404, 'not found'), false);
    assert.equal(classifyFreeExhaustion(400, 'invalid request'), false);
  });

  it('treats an empty-wallet 401 as exhaustion, not auth', () => {
    assert.equal(classifyFreeExhaustion(401, '{"error":"Insufficient balance"}'), true);
    assert.equal(classifyFreeExhaustion(401, 'Invalid credential'), false);
    assert.deepEqual(classifyFreeFailure(401, 'Insufficient balance'), { exhausted: true, rateLimited: false });
  });

  it('distinguishes transient rate limiting from spent quota', () => {
    const message = 'Rate limit exceeded. Please try again later.';
    assert.match(message, RATE_LIMIT_MESSAGE_RE);
    assert.deepEqual(classifyFreeFailure(429, ''), { exhausted: true, rateLimited: true });
    assert.deepEqual(classifyFreeFailure(403, message), { exhausted: true, rateLimited: true });
    assert.deepEqual(classifyFreeFailure(500, message), { exhausted: true, rateLimited: true });
    assert.deepEqual(classifyFreeFailure(402, ''), { exhausted: true, rateLimited: false });
    assert.deepEqual(classifyFreeFailure(403, 'You have exceeded your quota'), {
      exhausted: true,
      rateLimited: false,
    });
    assert.deepEqual(classifyFreeFailure(200, message), { exhausted: false, rateLimited: false });
  });

  it('treats "model is unavailable" as exhaustion on any failure status', () => {
    const msg = 'Upstream request failed: Model is unavailable.';
    assert.equal(classifyFreeExhaustion(500, msg), true);
    assert.equal(classifyFreeExhaustion(503, msg), true);
    assert.equal(classifyFreeExhaustion(null, msg), true);
    assert.deepEqual(classifyFreeFailure(500, msg), { exhausted: true, rateLimited: false });
  });

  it('treats deprecated/removed models as exhaustion on any failure status', () => {
    const msg = 'Model exo-free has been deprecated.';
    assert.match(msg, DEPRECATED_MODEL_RE);
    assert.equal(classifyFreeExhaustion(400, msg), true);
    assert.equal(classifyFreeExhaustion(null, msg), true);
    assert.deepEqual(classifyFreeFailure(null, msg), { exhausted: true, rateLimited: false });
  });

  it('treats "Model access is disabled" as exhaustion on non-auth failure statuses', () => {
    const msg = 'AI.Error.Authentication: Model access is disabled';
    assert.match(msg, ACCESS_DISABLED_RE);
    // 401 is auth (core/failover.js decides it before any quota wording):
    // the exhaustion classifier must agree, never open a 12h quota latch.
    assert.equal(classifyFreeExhaustion(401, msg), false);
    assert.equal(classifyFreeExhaustion(403, msg), true);
    assert.equal(classifyFreeExhaustion(null, msg), true);
    assert.deepEqual(classifyFreeFailure(403, msg), { exhausted: true, rateLimited: false });
  });

  it('treats "Model unavailable: <id>" as exhaustion on any failure status', () => {
    const msg = 'Model unavailable: opencode/longcat-2.5-free';
    assert.match(msg, MODEL_UNAVAILABLE_RE);
    assert.equal(classifyFreeExhaustion(404, msg), true);
    assert.equal(classifyFreeExhaustion(null, msg), true);
    assert.deepEqual(classifyFreeFailure(404, msg), { exhausted: true, rateLimited: false });
  });

  it('classifies nested retry-hook errors via the flattened haystack', () => {
    // The reported ses_ee2d51 shape: the failure arrives nested one level
    // deep, so top-level `err.message` is empty and only the haystack
    // carries the vendor text.
    const nested = {
      type: 'error',
      error: { type: 'FreeUsageLimitError', message: 'Rate limit exceeded. Please try again later.' },
    };
    assert.equal(nested.message, undefined);
    assert.match(mismatchHaystack(nested, ''), RATE_LIMIT_MESSAGE_RE);
    assert.deepEqual(classifyFreeFailure(null, mismatchHaystack(nested, '')), {
      exhausted: true,
      rateLimited: true,
    });
    const deprecated = { type: 'error', error: { message: 'Model exo-free has been deprecated.' } };
    assert.deepEqual(classifyFreeFailure(null, mismatchHaystack(deprecated, '')), {
      exhausted: true,
      rateLimited: false,
    });
  });
  it('detects wire-protocol mismatches without calling them exhaustion', () => {
    const err = { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' };
    assert.match(err.message, PROTOCOL_MISMATCH_RE);
    assert.match(err.type, PROTOCOL_MISMATCH_RE);
    assert.equal(isProtocolMismatch(err), true);
    assert.equal(isProtocolMismatch({ message: 'Model does not support this protocol.' }), true);
    assert.equal(isProtocolMismatch('ModelProtocolUnsupported'), true);
    assert.equal(isProtocolMismatch(null, 'Model does not support this protocol.'), true);
    assert.equal(isProtocolMismatch({ type: 'rate_limit', message: '429 too many requests' }), false);
    assert.equal(isProtocolMismatch(null), false);
    assert.equal(isProtocolMismatch('plain failure'), false);
    // A protocol miss must never latch as quota exhaustion (any status).
    assert.deepEqual(classifyFreeFailure(400, 'Model does not support this protocol.'), {
      exhausted: false,
      rateLimited: false,
    });
    assert.deepEqual(classifyFreeFailure(null, 'ModelProtocolUnsupported'), {
      exhausted: false,
      rateLimited: false,
    });
  });

  it('detects nested send-time protocol errors (ModelProtocolUnsupported wrapper)', () => {
    // The reported ses_ee8036 shape: the send fails before dispatch with
    // the mismatch nested one level deep, not flat on the error object.
    const nested = {
      type: 'error',
      error: { type: 'ModelProtocolUnsupported', message: 'Model does not support this protocol.' },
    };
    assert.equal(isProtocolMismatch(nested), true);
    assert.equal(
      isProtocolMismatch({ error: { message: 'Model does not support this protocol.' } }),
      true,
    );
    assert.equal(isProtocolMismatch({ type: 'error', error: { type: 'other' } }), false);
    assert.equal(isProtocolMismatch(JSON.stringify(nested)), true);
  });

  it('treats a wrong-route HTTP 404 with model context as a protocol mismatch (ses_e96f0168 shape)', () => {
    // The warming/generation failure: `Provider request failed with HTTP
    // 404` with no model wording — the model rode the wrong endpoint path.
    assert.equal(isProtocolMismatch({ type: 'InvalidRequest', message: 'Provider request failed with HTTP 404' }), true);
    assert.equal(isProtocolMismatch('Provider request failed with HTTP 404', 'model muse-spark not found'), true);
    assert.equal(
      isProtocolMismatch({ status: 404, message: 'model gemini-4-argon-contributor not found on this endpoint' }),
      true,
    );
    // A context-free 404 (missing message fetch, bad URL) is NOT a model miss.
    assert.equal(isProtocolMismatch({ status: 404, message: 'not found' }), false);
    assert.equal(isProtocolMismatch('plain failure'), false);
    // And it still never latches as quota exhaustion.
    assert.deepEqual(classifyFreeFailure(404, 'Provider request failed with HTTP 404'), {
      exhausted: false,
      rateLimited: false,
    });
  });
});

describe('isFreeModelRef', () => {
  const table = {
    review: { go: 'g/a', free: 'f/b' },
    generic: { go: 'g/x', free: 'big-pickle' },
  };

  it('prefers the configured table: any free entry matches', () => {
    assert.equal(isFreeModelRef({ providerID: 'f', id: 'b' }, table), true);
    // bare-id match (model refs without a provider in the config)
    assert.equal(isFreeModelRef({ providerID: 'opencode', id: 'big-pickle' }, table), true);
  });

  it('a configured go entry means paid, even with a -free suffix', () => {
    assert.equal(isFreeModelRef({ providerID: 'g', id: 'a' }, table), false);
    assert.equal(
      isFreeModelRef({ providerID: 'g', id: 'weird-free' }, { t: { go: 'g/weird-free', free: 'f/b' } }),
      false,
    );
  });

  it('falls back to the -free suffix without a usable table', () => {
    assert.equal(isFreeModelRef({ providerID: 'opencode', id: 'muse-spark-1.3-contributor-free' }, null), true);
    // v1 splitModelRef shape carries modelID instead of id
    assert.equal(isFreeModelRef({ providerID: 'opencode', modelID: 'x-free' }, {}), true);
    assert.equal(isFreeModelRef({ providerID: 'opencode', id: 'claude-opus-5' }, null), false);
    assert.equal(isFreeModelRef({ providerID: 'opencode', id: 'big-pickle' }, null), false);
  });

  it('rejects junk refs', () => {
    assert.equal(isFreeModelRef(null, table), false);
    assert.equal(isFreeModelRef('f/b', table), false);
    assert.equal(isFreeModelRef({ id: '' }, table), false);
  });
});

describe('markFreeQuota / freshness (normalized windows + escalation)', () => {
  it('registers a spent-quota latch and only ever extends it', () => {
    const dir = tempCache('modelselect-fq-');
    try {
      assert.equal(isFreeQuotaFresh(dir), false, 'no latch -> not fresh');
      const at = Date.now();
      const first = markFreeQuota(dir, { model: 'f/b', detail: 'http 429' }, at);
      assert.ok(first);
      assert.equal(first.at, at);
      assert.equal(first.until, at + FREE_QUOTA_TTL_MS);
      assert.equal(first.kind, 'exhaustion');
      assert.equal(first.model, 'f/b');
      assert.equal(isFreeQuotaFresh(dir, at), true);

      // A later failure re-registers evidence but keeps the first window.
      const again = markFreeQuota(dir, { model: 'f/b', detail: 'retry error' }, at + 60_000);
      assert.equal(again.at, at, 'fresh latch keeps first-detection at');
      assert.equal(again.until, at + FREE_QUOTA_TTL_MS);
      assert.equal(again.updatedAt, at + 60_000);

      assert.equal(isFreeQuotaFresh(dir, at + FREE_QUOTA_TTL_MS - 1), true);
      assert.equal(isFreeQuotaFresh(dir, at + FREE_QUOTA_TTL_MS), false, 'exactly at the deadline -> expired');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses the ten-minute shared backoff for a rate-limit signal, then escalates', () => {
    const dir = tempCache('modelselect-fq-rate-');
    try {
      const at = Date.now();
      const first = markFreeQuota(
        dir,
        { kind: 'rate-limit', model: 'f/b', detail: 'Rate limit exceeded. Please try again later.' },
        at,
      );
      assert.equal(first.kind, 'rate-limit');
      assert.equal(first.until, at + SHARED_RATE_LIMIT_TTL_MS);
      assert.equal(isFreeQuotaFresh(dir, at + SHARED_RATE_LIMIT_TTL_MS - 1), true);
      assert.equal(isFreeQuotaFresh(dir, at + SHARED_RATE_LIMIT_TTL_MS), false, 'exactly 10m -> expired');

      // A quota exhaustion is stronger: it upgrades the kind and the window.
      const later = markFreeQuota(
        dir,
        { kind: 'exhaustion', model: 'f/b', detail: 'quota spent' },
        at + 60_000,
      );
      assert.equal(later.kind, 'exhaustion');
      assert.equal(later.until, at + 60_000 + FREE_QUOTA_TTL_MS);
      assert.equal(later.updatedAt, at + 60_000);

      // ...but a rate-limit never downgrades an exhaustion latch.
      const weaker = markFreeQuota(dir, { kind: 'rate-limit', model: 'f/b' }, at + 120_000);
      assert.equal(weaker.kind, 'exhaustion');
      assert.equal(weaker.until, later.until);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses a one-hour window for a rejected key (auth), escalated by a later quota failure', () => {
    const dir = tempCache('modelselect-fq-auth-');
    try {
      const at = Date.now();
      const first = markFreeQuota(dir, { kind: 'auth', model: 'p/m', detail: 'http 401' }, at);
      assert.equal(first.kind, 'auth');
      assert.equal(first.until, at + FREE_RATE_LIMIT_TTL_MS, 'a fixed credential recovers in an hour');
      assert.equal(isFreeQuotaFresh(dir, at, 'p/m'), true);

      // Exhaustion outranks auth: the arriving 12h window wins.
      const later = markFreeQuota(dir, { kind: 'exhaustion', model: 'p/m', detail: 'again' }, at + 60_000);
      assert.equal(later.kind, 'exhaustion');
      assert.equal(later.until, at + 60_000 + FREE_QUOTA_TTL_MS);

      // A second auth failure cannot shorten or relabel it.
      const authAgain = markFreeQuota(dir, { kind: 'auth', model: 'p/m' }, at + 120_000);
      assert.equal(authAgain.kind, 'exhaustion');
      assert.equal(authAgain.until, later.until);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses a twelve-hour window for a paid/external limit and keeps its kind on a tie', () => {
    const dir = tempCache('modelselect-fq-paid-');
    try {
      const at = Date.now();
      const first = markFreeQuota(
        dir,
        { kind: 'paid-limit', model: 'console-openrouter/openrouter/free', detail: 'retry error' },
        at,
      );
      assert.equal(first.kind, 'paid-limit');
      assert.equal(first.until, at + PAID_LIMIT_TTL_MS);
      assert.equal(isFreeQuotaFresh(dir, at, 'console-openrouter/openrouter/free'), true);
      assert.equal(isFreeQuotaFresh(dir, at + PAID_LIMIT_TTL_MS - 1), true);
      assert.equal(isFreeQuotaFresh(dir, at + PAID_LIMIT_TTL_MS), false);

      // Exhaustion ties (both are the 12h quota window): the stored label is
      // kept and the first window is not extended by a plain repeat.
      const later = markFreeQuota(
        dir,
        { kind: 'exhaustion', model: 'console-openrouter/openrouter/free', detail: 'again' },
        at + 60_000,
      );
      assert.equal(later.kind, 'paid-limit');
      assert.equal(later.until, at + PAID_LIMIT_TTL_MS);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('normalizes the decision-table kind free-exhausted and the legacy rate-limited spelling', () => {
    const dir = tempCache('modelselect-fq-kind-');
    try {
      const at = Date.now();
      const e = markFreeQuota(dir, { model: 'm/one', kind: 'free-exhausted', detail: 'decision' }, at);
      assert.equal(e.kind, 'exhaustion');
      assert.equal(e.until, at + FREE_QUOTA_TTL_MS);
      const r = markFreeQuota(dir, { model: 'm/two', kind: 'rate-limited' }, at);
      assert.equal(r.kind, 'rate-limit');
      assert.equal(r.until, at + SHARED_RATE_LIMIT_TTL_MS);
      // A stored legacy kind still counts as the recognized kind when a
      // later failure reads it back for escalation.
      const raw = readFreeQuota(dir);
      raw.models['m/one'].kind = 'free-exhausted';
      fs.writeFileSync(path.join(dir, FREE_QUOTA_BASENAME), JSON.stringify(raw), 'utf8');
      const later = markFreeQuota(dir, { model: 'm/one', kind: 'rate-limit' }, at + 60_000);
      assert.equal(later.kind, 'exhaustion', 'legacy kind is recognized, not re-derived');
      assert.equal(later.until, at + FREE_QUOTA_TTL_MS);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses an explicit until/ttlMs verbatim (the failover decision owns the TTL)', () => {
    const dir = tempCache('modelselect-fq-explicit-');
    try {
      const at = Date.now();
      const fromTtl = markFreeQuota(dir, { model: 'x/one', ttlMs: 5 * 60_000, detail: 'decision' }, at);
      assert.equal(fromTtl.kind, 'exhaustion');
      assert.equal(fromTtl.until, at + 5 * 60_000, 'ttlMs wins over the 12h kind window');
      const fromUntil = markFreeQuota(dir, { model: 'x/two', until: at + 20 * 60_000 }, at);
      assert.equal(fromUntil.until, at + 20 * 60_000, 'explicit until is stored as given');
      // An explicit absolute deadline still escalates; a repeated explicit
      // ttlMs must not slide the first-detection window.
      const short = markFreeQuota(dir, { model: 'x/two', until: at + 2 * 60_000 }, at + 1000);
      assert.equal(short.until, at + 20 * 60_000);
      const sameKind = markFreeQuota(dir, { model: 'x/two', ttlMs: 60 * 60_000 }, at + 2000);
      assert.equal(sameKind.until, at + 20 * 60_000, 'explicit ttlMs must not slide a fresh latch');
      assert.equal(sameKind.at, at);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('agrees with decideFailover latch TTLs (one TTL truth)', () => {
    const dir = tempCache('modelselect-fq-parity-');
    try {
      const at = Date.now();
      const cases = [
        { status: 429, bodyText: 'rate limit exceeded', isFree: true },
        { status: 402, bodyText: 'quota exhausted', isFree: true },
        { status: 401, bodyText: 'unauthorized', isFree: true },
        { status: 429, bodyText: 'too many requests', isFree: false },
      ];
      cases.forEach((input, i) => {
        const d = decideFailover(input);
        assert.ok(d.latch, `case ${i} has a latch`);
        const model = `p/m${i}`;
        const entry = markFreeQuota(dir, { model, kind: d.latch.kind, ttlMs: d.latch.ttlMs }, at);
        assert.equal(entry.until - at, d.latch.ttlMs, `case ${i}: writer uses the decision TTL`);
        assert.equal(isFreeQuotaFresh(dir, at, model), true);
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('opens a NEW window only after expiry (the "new check")', () => {
    const dir = tempCache('modelselect-fq-');
    try {
      const at = Date.now();
      markFreeQuota(dir, { detail: 'first' }, at);
      const later = at + FREE_QUOTA_TTL_MS + 1;
      const next = markFreeQuota(dir, { detail: 'second' }, later);
      assert.equal(next.at, later, 'expired latch restarts from the new failure');
      assert.equal(next.until, later + FREE_QUOTA_TTL_MS);
      assert.equal(isFreeQuotaFresh(dir, later), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads back the raw file and survives missing/corrupt files', () => {
    const dir = tempCache('modelselect-fq-');
    try {
      assert.equal(readFreeQuota(dir), null, 'missing -> null');
      assert.deepEqual(readFreeQuota(''), null, 'no cacheDir -> null');
      const at = Date.now();
      const entry = markFreeQuota(dir, { model: 'f/b', detail: 'x' }, at);
      const raw = readFreeQuota(dir);
      assert.equal(raw.version, 2, 'per-model file shape');
      assert.equal(raw.models['f/b'].at, at);
      assert.equal(raw.models['f/b'].detail, 'x');
      assert.deepEqual(raw.models['f/b'], {
        at: entry.at,
        until: entry.until,
        kind: entry.kind,
        detail: entry.detail,
        updatedAt: entry.updatedAt,
      });

      fs.writeFileSync(path.join(dir, FREE_QUOTA_BASENAME), 'nope{', 'utf8');
      assert.equal(readFreeQuota(dir), null, 'corrupt -> null');
      assert.equal(isFreeQuotaFresh(dir, at, 'f/b'), false, 'corrupt -> not fresh');
      fs.writeFileSync(path.join(dir, FREE_QUOTA_BASENAME), '[]', 'utf8');
      assert.equal(readFreeQuota(dir), null, 'array -> null');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('latches per model: siblings stay free, legacy v1 stays global', () => {
    const dir = tempCache('modelselect-fq-per-');
    try {
      const at = Date.now();
      markFreeQuota(dir, { model: 'opencode/a-free', detail: 'http 429' }, at);
      assert.equal(isFreeQuotaFresh(dir, at, 'opencode/a-free'), true, 'the failing model is latched');
      assert.equal(isFreeQuotaFresh(dir, at, 'opencode/b-free'), false, 'the sibling stays free');
      assert.equal(isFreeQuotaFresh(dir, at), true, 'any-model queries still see it');

      // A second model gets its own independent window.
      markFreeQuota(dir, { model: 'opencode/b-free', kind: 'rate-limit', detail: 'rl' }, at + 1000);
      const raw = readFreeQuota(dir);
      assert.deepEqual(Object.keys(raw.models).sort(), ['opencode/a-free', 'opencode/b-free']);
      assert.equal(raw.models['opencode/b-free'].until - raw.models['opencode/b-free'].at, SHARED_RATE_LIMIT_TTL_MS);

      // A model-less mark latches the legacy global '*' key: everything
      // reads fresh.
      markFreeQuota(dir, { detail: 'no model' }, at + 2000);
      assert.equal(isFreeQuotaFresh(dir, at + 2000, 'opencode/anything'), true);

      // A legacy v1 file (single entry, model field) still reads as-is.
      fs.writeFileSync(
        path.join(dir, FREE_QUOTA_BASENAME),
        JSON.stringify({ version: 1, at, until: at + FREE_QUOTA_TTL_MS, kind: 'exhaustion', model: 'f/b' }),
        'utf8',
      );
      assert.equal(isFreeQuotaFresh(dir, at, 'f/b'), true, 'v1 model entry');
      assert.equal(isFreeQuotaFresh(dir, at, 'f/other'), false, 'v1 latch only covers its model');
      fs.writeFileSync(
        path.join(dir, FREE_QUOTA_BASENAME),
        JSON.stringify({ version: 1, at, until: at + FREE_QUOTA_TTL_MS, kind: 'exhaustion', model: null }),
        'utf8',
      );
      assert.equal(isFreeQuotaFresh(dir, at, 'f/other'), true, 'v1 model-less latch is global');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes to the path routing sync reads', () => {
    assert.equal(FREE_QUOTA_BASENAME, 'free-quota.json');
    assert.equal(FREE_QUOTA_FILE, '.opencode/.modelselect-cache/free-quota.json');
    assert.equal(FREE_QUOTA_TTL_MS, 12 * 60 * 60 * 1000);
    assert.equal(FREE_RATE_LIMIT_TTL_MS, 60 * 60 * 1000);
    assert.equal(PAID_LIMIT_TTL_MS, FREE_QUOTA_TTL_MS);
    const dir = tempCache('modelselect-fq-');
    try {
      markFreeQuota(dir, { detail: 'x' });
      assert.ok(fs.existsSync(path.join(dir, 'free-quota.json')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('freeQuotaFresh rejects unusable entries', () => {
    const now = 1_000_000;
    assert.equal(freeQuotaFresh(null, now), false);
    assert.equal(freeQuotaFresh('x', now), false);
    assert.equal(freeQuotaFresh({ at: 1 }, now), false, 'missing until');
    assert.equal(freeQuotaFresh({ at: now, until: 'soon' }, now), false, 'non-numeric until');
    assert.equal(freeQuotaFresh({ at: now, until: now }, now), false, 'until > at required');
    assert.equal(freeQuotaFresh({ at: now - 5, until: now }, now), false, 'until > now required');
    assert.equal(freeQuotaFresh({ at: now - 5, until: now + 5 }, now), true);
    assert.equal(
      freeQuotaFresh({ at: now - 5, until: now + 5 }),
      false,
      'default now = Date.now(), long past the tiny fixture',
    );
  });
});

describe('readModelTable', () => {
  it('reads task-types from the model-config cache and memoizes on mtime+size', () => {
    const dir = tempCache('modelselect-fq-');
    try {
      assert.equal(readModelTable(dir), null, 'missing -> null');
      const table = { review: { go: 'g/a', free: 'f/b' } };
      fs.writeFileSync(
        path.join(dir, 'model-config-cache.json'),
        JSON.stringify({ fetchedAt: 1, config: { 'task-types': table } }),
        'utf8',
      );
      const first = readModelTable(dir);
      assert.deepEqual(first, table);
      assert.equal(readModelTable(dir), first, 'unchanged file returns the memoized table');
      // A rewrite invalidates the memo (size differs even in the same ms).
      const next = { review: { go: 'g/c', free: 'f/d' }, code: { go: 'g/e', free: 'f/f' } };
      fs.writeFileSync(
        path.join(dir, 'model-config-cache.json'),
        JSON.stringify({ fetchedAt: 2, config: { 'task-types': next } }),
        'utf8',
      );
      assert.deepEqual(readModelTable(dir), next);
      // snake_case variant
      fs.writeFileSync(
        path.join(dir, 'model-config-cache.json'),
        JSON.stringify({ fetchedAt: 3, config: { task_types: table } }),
        'utf8',
      );
      assert.deepEqual(readModelTable(dir), table);
      // corrupt + wrong shapes -> null (and the memo never serves them)
      fs.writeFileSync(path.join(dir, 'model-config-cache.json'), 'nope{', 'utf8');
      assert.equal(readModelTable(dir), null);
      fs.writeFileSync(path.join(dir, 'model-config-cache.json'), JSON.stringify({ config: [] }), 'utf8');
      assert.equal(readModelTable(dir), null);
      clearModelTableCache();
      assert.equal(readModelTable(dir), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
