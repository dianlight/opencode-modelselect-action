'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { decideFailover, decideIntercept, mergeFailureReason } = require('../src/shared/core/failover');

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

  it('treats transport 5xx as retry without quota latch', () => {
    const d = decideFailover({ status: 503, bodyText: 'upstream connect error', isFree: false });
    assert.equal(d.kind, 'transport');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });
});

describe('mergeFailureReason', () => {
  it('keeps a classified cause over a later generic stream error', () => {
    assert.equal(mergeFailureReason('auth', 'error:provider.invalid-output'), 'auth');
    assert.equal(mergeFailureReason('rate-limited', 'error:provider.invalid-output'), 'rate-limited');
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
