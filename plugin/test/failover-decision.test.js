'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { decideFailover, decideIntercept, mergeFailureReason } = require('../src/shared/core/failover');
const {
  syntheticProxyInfoFromBody,
  syntheticProxyInfoFromError,
  stampedKindFor,
} = require('../src/v2');

describe('decideFailover', () => {
  it('classifies catalog-miss without latch', () => {
    const d = decideFailover({ status: 400, bodyText: 'Model not found: opencode/x', isFree: true });
    assert.equal(d.kind, 'catalog-miss');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
    assert.equal(d.reResolve, true);
  });

  it('classifies protocol mismatch without latch', () => {
    const d = decideFailover({ status: 400, bodyText: 'ModelProtocolUnsupported: does not support this protocol', isFree: true });
    assert.equal(d.kind, 'protocol-mismatch');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });

  it('classifies rate-limit for free model', () => {
    const d = decideFailover({ status: 429, bodyText: 'rate limit exceeded', isFree: true });
    assert.equal(d.kind, 'rate-limit');
    assert.ok(d.latch);
    assert.equal(d.latch.kind, 'rate-limit');
    assert.equal(d.retry, true);
  });

  it('classifies free exhaustion', () => {
    const d = decideFailover({ status: 402, bodyText: 'quota exhausted', isFree: true });
    assert.equal(d.kind, 'free-exhausted');
    assert.ok(d.latch);
    assert.equal(d.retry, true);
  });

  it('classifies paid limit', () => {
    const d = decideFailover({ status: 429, bodyText: 'too many requests', isFree: false });
    assert.equal(d.kind, 'paid-limit');
    assert.ok(d.latch);
    assert.equal(d.latch.kind, 'paid-limit');
  });

  it('classifies auth as latch+retry', () => {
    const d = decideFailover({ status: 401, bodyText: 'unauthorized', isFree: false });
    assert.equal(d.kind, 'auth');
    assert.ok(d.latch);
    assert.equal(d.latch.kind, 'auth', 'a rejected key is not a paid-side limit');
    assert.equal(d.retry, true);
  });

  it('classifies a 401 empty wallet as a spend limit, not auth', () => {
    const paid = decideFailover({ status: 401, bodyText: '{"error":"Insufficient balance"}', isFree: false });
    assert.equal(paid.kind, 'paid-limit');
    assert.equal(paid.latch.kind, 'paid-limit');
    assert.equal(paid.retry, true);
    const free = decideFailover({ status: 401, bodyText: '{"error":"Insufficient balance"}', isFree: true });
    assert.equal(free.kind, 'free-exhausted');
    assert.equal(free.latch.kind, 'free-exhausted');
  });

  it('keeps a 401 rejected credential as auth', () => {
    for (const bodyText of ['{"error":"Unauthorized - Invalid token"}', 'Invalid credential']) {
      const d = decideFailover({ status: 401, bodyText, isFree: false });
      assert.equal(d.kind, 'auth', bodyText);
      assert.equal(d.latch.kind, 'auth', bodyText);
    }
  });

  it('lets 401 win over quota wording (auth, never a quota latch)', () => {
    for (const bodyText of ['quota exceeded', 'Model access is disabled', 'Model is unavailable.']) {
      const d = decideFailover({ status: 401, bodyText, isFree: true });
      assert.equal(d.kind, 'auth', bodyText);
      assert.equal(d.latch.kind, 'auth', bodyText);
    }
  });

  it('treats transport 5xx as retry without quota latch', () => {
    const d = decideFailover({ status: 503, bodyText: 'upstream connect error', isFree: false });
    assert.equal(d.kind, 'transport');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });

  it('classifies a content-filter refusal without latch', () => {
    const d = decideFailover({
      status: 400,
      bodyText: JSON.stringify({ error: { code: 'content_filter', message: 'flagged by content policy' } }),
      isFree: true,
    });
    assert.equal(d.kind, 'refusal');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });

  it('classifies a refusal finish reason without latch', () => {
    const d = decideFailover({
      status: 200,
      error: { type: 'provider.invalid-output', message: 'finish_reason: refusal' },
      isFree: false,
    });
    assert.equal(d.kind, 'refusal');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
    assert.equal(d.refusalSource, 'inferred', 'unknown version keeps the inferred fallback');
  });

  it('classifies an explicit 2.5.1 content-filter finish with omitted evidence', () => {
    const d = decideFailover({
      status: 200,
      serverVersion: '2.5.1',
      bodyText: JSON.stringify({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }),
      isFree: true,
    });
    assert.equal(d.kind, 'refusal');
    assert.equal(d.refusalSource, 'explicit');
    assert.equal(d.latch, null);
  });

  it('lets an explicit refusal beat paid-limit wording', () => {
    const d = decideFailover({
      status: 429,
      serverVersion: '2.5.1',
      explicitRefusal: true,
      bodyText: 'rate limit exceeded: quota exhausted',
      isFree: false,
    });
    assert.equal(d.kind, 'refusal');
    assert.equal(d.refusalSource, 'explicit');
    assert.equal(d.latch, null);
  });

  it('never classifies ordinary prose about refusals on a 2.5.1+ server', () => {
    const d = decideFailover({
      status: 200,
      serverVersion: '2.6.0',
      bodyText: 'Additional refusal evidence may be unavailable or omitted. A model refused request is a content_filter finish.',
      isFree: true,
    });
    assert.notEqual(d.kind, 'refusal');
  });

  it('keeps the inferred fallback below 2.5.1', () => {
    const d = decideFailover({
      status: 403,
      serverVersion: '2.4.4',
      bodyText: 'request refused: flagged by content policy',
      isFree: true,
    });
    assert.equal(d.kind, 'refusal');
    assert.equal(d.refusalSource, 'inferred');
    assert.equal(d.latch, null);
  });

  it('classifies an upstream validation failure without latch', () => {
    const d = decideFailover({
      status: 400,
      error: {
        type: 'provider.invalid-request',
        message: 'Upstream request failed: [validation_error] Validation failed: input/5/output: must be string; input/5/output: must be array; input/5/output: must match a schema in anyOf',
      },
      isFree: true,
    });
    assert.equal(d.kind, 'invalid-request');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });

  it('classifies a truncated stream (invalid-output) as retry without latch', () => {
    const d = decideFailover({
      status: 200,
      error: { type: 'provider.invalid-output', message: 'OpenAI Chat stream ended without finish_reason' },
      isFree: true,
    });
    assert.equal(d.kind, 'invalid-output');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
    assert.equal(d.reResolve, true);
    assert.equal(d.terminal, false);
  });

  it('classifies a stream that ended without a terminal event as invalid-output', () => {
    const d = decideFailover({
      status: 200,
      error: { type: 'provider.invalid-output', message: 'upstream stream ended without a terminal event' },
      isFree: false,
    });
    assert.equal(d.kind, 'invalid-output');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });

  it('keeps quota classification ahead of invalid-output wording', () => {
    const d = decideFailover({
      status: 429,
      bodyText: 'provider.invalid-output: rate limit exceeded',
      isFree: true,
    });
    assert.equal(d.kind, 'rate-limit');
    assert.ok(d.latch);
  });

  it('keeps the deprecated-model exhaustion latch ahead of invalid-request', () => {
    const d = decideFailover({
      status: 400,
      bodyText: 'InvalidRequest: Model exo-free has been deprecated.',
      isFree: true,
    });
    assert.equal(d.kind, 'free-exhausted');
    assert.ok(d.latch);
  });

  it('keeps quota classification ahead of a generic invalid-request wording', () => {
    const d = decideFailover({
      status: 429,
      bodyText: 'validation_error: rate limit exceeded',
      isFree: true,
    });
    assert.equal(d.kind, 'rate-limit');
    assert.ok(d.latch);
  });
});

describe('mergeFailureReason', () => {
  it('keeps a classified cause over a later generic stream error', () => {
    assert.equal(mergeFailureReason('auth', 'error:provider.invalid-output'), 'auth');
    assert.equal(mergeFailureReason('rate-limited', 'error:provider.invalid-output'), 'rate-limited');
    assert.equal(mergeFailureReason('rate-limited', 'invalid-output'), 'rate-limited');
    assert.equal(mergeFailureReason('exhausted', 'unavailable'), 'exhausted');
  });

  it('lets a classified cause replace a generic one or another cause', () => {
    assert.equal(mergeFailureReason(undefined, 'auth'), 'auth');
    assert.equal(mergeFailureReason('error:provider.invalid-output', 'auth'), 'auth');
    assert.equal(mergeFailureReason('auth', 'paid-limit'), 'paid-limit');
  });

  it('keeps the latest when both are generic', () => {
    assert.equal(mergeFailureReason('error:a', 'error:b'), 'error:b');
    assert.equal(mergeFailureReason('unavailable', 'error:x'), 'error:x');
  });
});

describe('decideIntercept', () => {
  it('treats a hook answer as the terminal outcome for the request', () => {
    const d = decideIntercept({ outcome: 'answer' });
    assert.equal(d.kind, 'intercept');
    assert.equal(d.terminal, true);
    assert.equal(d.retry, false);
    assert.equal(d.reResolve, false);
    assert.equal(d.latch, null);
    assert.deepEqual(d.report, { level: 'info', cause: 'intercept' });
  });

  it('leaves a declined request to normal routing', () => {
    const d = decideIntercept({ outcome: 'decline' });
    assert.equal(d.kind, 'intercept-declined');
    assert.equal(d.terminal, false);
    assert.equal(d.retry, false);
    assert.equal(d.latch, null);
    assert.equal(d.report, null);
  });

  it('reports an error outcome without retry or latch', () => {
    const d = decideIntercept({ outcome: 'error' });
    assert.equal(d.kind, 'intercept-error');
    assert.equal(d.terminal, false);
    assert.equal(d.retry, false);
    assert.equal(d.latch, null);
    assert.deepEqual(d.report, { level: 'warning', cause: 'intercept-error' });
  });

  it('defaults an unknown outcome to decline', () => {
    const d = decideIntercept({ outcome: 'nonsense' });
    assert.equal(d.kind, 'intercept-declined');
  });

  it('is part of the shared failover table via decideFailover', () => {
    assert.equal(decideFailover({ outcome: 'answer' }).kind, 'intercept');
    assert.equal(decideFailover({ outcome: 'decline' }).kind, 'intercept-declined');
    assert.equal(decideFailover({ outcome: 'error' }).kind, 'intercept-error');
    // Failure classification is untouched when no outcome is supplied.
    assert.equal(decideFailover({ status: 503, bodyText: 'x' }).kind, 'transport');
  });
});

describe('synthetic proxy envelope stamps', () => {
  const syntheticBody = (extra) => JSON.stringify({
    error: {
      message: 'modelselect proxy: upstream error 403 on opencode/x; failing over inside proxy (not forwarding provider error)',
      type: 'modelselect_upstream_retry',
      code: 'modelselect_upstream_retry',
      ...extra,
    },
  });

  it('reads the stamped verdict kind, TTL and scope', () => {
    const info = syntheticProxyInfoFromBody(syntheticBody({
      modelselect_kind: 'auth', modelselect_ttl_ms: 3600000, modelselect_per_model: true,
    }));
    assert.deepEqual(info, {
      kind: 'auth', ttlMs: 3600000, perModel: true,
      upstreamStatus: null, upstreamCode: null, refusalSource: null,
    });
    const coded = syntheticProxyInfoFromBody(syntheticBody({
      modelselect_kind: 'unknown', modelselect_upstream_status: 403,
      modelselect_upstream_code: 'err_free_access_denied',
    }));
    assert.equal(coded.upstreamStatus, 403);
    assert.equal(coded.upstreamCode, 'err_free_access_denied');
    const refusal = syntheticProxyInfoFromBody(syntheticBody({
      modelselect_kind: 'refusal', modelselect_refusal_source: 'explicit',
    }));
    assert.equal(refusal.kind, 'refusal');
    assert.equal(refusal.refusalSource, 'explicit');
  });

  it('the synthetic wording alone would misclassify as paid-limit (the trap the stamp avoids)', () => {
    const d = decideFailover({ status: 503, bodyText: syntheticBody({}), isFree: false });
    assert.equal(d.kind, 'paid-limit');
    // With the stamp, a 403 stays auth and a refusal stays refusal.
    assert.equal(stampedKindFor(syntheticProxyInfoFromBody(syntheticBody({ modelselect_kind: 'auth' })).kind, false, null), 'auth');
    assert.equal(stampedKindFor(syntheticProxyInfoFromBody(syntheticBody({ modelselect_kind: 'refusal' })).kind, false, null), 'refusal');
  });

  it('normalizes free-side quota kinds to paid-limit for paid refs', () => {
    assert.equal(stampedKindFor('free-exhausted', false, null), 'paid-limit');
    assert.equal(stampedKindFor('rate-limit', false, false), 'paid-limit');
    assert.equal(stampedKindFor('free-exhausted', true, null), 'free-exhausted');
    assert.equal(stampedKindFor('rate-limit', true, false), 'rate-limit');
  });

  it('degrades an unstamped or bogus stamp to unknown, and non-synthetic bodies to null', () => {
    assert.equal(syntheticProxyInfoFromBody(syntheticBody({})).kind, 'unknown');
    assert.equal(syntheticProxyInfoFromBody(syntheticBody({ modelselect_kind: 'nonsense' })).kind, 'unknown');
    assert.equal(syntheticProxyInfoFromBody(JSON.stringify({ error: { message: 'upstream error 403' } })), null);
    assert.equal(syntheticProxyInfoFromBody('not json'), null);
  });

  it('finds the stamp on a nested host retry error, and wording-only errors as unknown', () => {
    const nested = syntheticProxyInfoFromError({
      error: { code: 'modelselect_upstream_quota', modelselect_kind: 'rate-limit', modelselect_per_model: false },
    });
    assert.deepEqual(nested, {
      kind: 'rate-limit', ttlMs: null, perModel: false,
      upstreamStatus: null, upstreamCode: null, refusalSource: null,
    });
    const wordingOnly = syntheticProxyInfoFromError({
      message: 'modelselect proxy: upstream error 403 on opencode/x; failing over inside proxy (not forwarding provider error)',
    });
    assert.deepEqual(wordingOnly, {
      kind: 'unknown', ttlMs: null, perModel: null,
      upstreamStatus: 403, upstreamCode: null, refusalSource: null,
    });
    assert.equal(syntheticProxyInfoFromError(new Error('boom')), null);
  });
});
