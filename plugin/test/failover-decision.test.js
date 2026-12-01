'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { decideFailover } = require('../src/shared/core/failover');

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
    assert.equal(d.retry, true);
  });

  it('treats transport 5xx as retry without quota latch', () => {
    const d = decideFailover({ status: 503, bodyText: 'upstream connect error', isFree: false });
    assert.equal(d.kind, 'transport');
    assert.equal(d.latch, null);
    assert.equal(d.retry, true);
  });
});
