'use strict';

/**
 * Pure helpers for the manual `/modelselect wait`:
 * - `parseWaitDuration` distinguishes a duration arg from a ref arg,
 * - `waitBlockers` (strict ref / any-chain / unknown-chain semantics),
 * - `nextWaitWakeAt` (earliest latch expiry, clamped to the cap),
 * - the two single-writer cache files round-trip and never cross.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_WAIT_MAX_MS,
  parseWaitDuration,
  waitBlockers,
  nextWaitWakeAt,
  formatWaitBlockers,
  waitRequestsFile,
  waitStateFile,
  readWaitRequests,
  readWaitState,
  writeWaitState,
  clearWaitState,
} = require('../src/shared/wait');

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);

function quota(entries) {
  const models = {};
  for (const [key, until] of Object.entries(entries)) {
    models[key] = { at: NOW - 1000, until, kind: 'rate-limit', detail: 'http 429', updatedAt: NOW - 1000 };
  }
  return { version: 2, models };
}

describe('parseWaitDuration', () => {
  it('reads unit suffixes and bare milliseconds', () => {
    assert.equal(parseWaitDuration('30s'), 30000);
    assert.equal(parseWaitDuration('15m'), 900000);
    assert.equal(parseWaitDuration('2h'), 7200000);
    assert.equal(parseWaitDuration('500ms'), 500);
    assert.equal(parseWaitDuration('4000'), 4000);
    assert.equal(parseWaitDuration('1.5h'), 5400000);
    assert.equal(parseWaitDuration(' 12h '), 43200000);
  });

  it('rejects refs and prose so the command can tell the two args apart', () => {
    assert.equal(parseWaitDuration('opencode/free-a'), null);
    assert.equal(parseWaitDuration('free-a'), null);
    assert.equal(parseWaitDuration('tomorrow'), null);
    assert.equal(parseWaitDuration('-5m'), null);
    assert.equal(parseWaitDuration(''), null);
    assert.equal(parseWaitDuration(null), null);
  });
});

describe('waitBlockers', () => {
  it('takes the raw free-quota payload (it extracts entries itself)', () => {
    const raw = quota({ 'opencode/free-a': NOW + 3600000 });
    assert.equal(waitBlockers(raw, { ref: 'opencode/free-a', now: NOW }).length, 1);
  });

  it('is strict with an explicit ref: only that ref blocks', () => {
    const latches = quota({ 'opencode/free-a': NOW + 3600000 });
    assert.equal(waitBlockers(latches, { ref: 'opencode/free-a', now: NOW }).length, 1);
    assert.deepEqual(waitBlockers(latches, { ref: 'opencode/free-b', now: NOW }), []);
    // The legacy global latch applies to every ref.
    const global = quota({ '*': NOW + 3600000 });
    assert.equal(waitBlockers(global, { ref: 'opencode/free-b', now: NOW }).length, 1);
  });

  it('with no ref, wakes as soon as ONE chain model is free', () => {
    const both = quota({
      'opencode/free-a': NOW + 3600000,
      'opencode-go/free-b': NOW + 3600000,
    });
    assert.equal(
      waitBlockers(both, { chain: ['opencode/free-a', 'opencode-go/free-b'], now: NOW }).length,
      2,
      'every chain model latched => still blocked',
    );
    const oneFree = quota({ 'opencode/free-a': NOW + 3600000 });
    assert.deepEqual(
      waitBlockers(oneFree, { chain: ['opencode/free-a', 'opencode-go/free-b'], now: NOW }),
      [],
      'one free chain model satisfies the wait',
    );
  });

  it('falls back to "any latch blocks" when the chain is unknown', () => {
    const latches = quota({ 'opencode/free-a': NOW + 3600000 });
    assert.equal(waitBlockers(latches, { chain: [], now: NOW }).length, 1);
    assert.equal(waitBlockers(latches, { now: NOW }).length, 1);
  });

  it('one global "*" latch blocks a whole multi-model chain', () => {
    // Regression: the single '*' entry satisfies BOTH targets and must not
    // dedupe into "only one target hit => a model is free".
    const global = quota({ '*': NOW + 3600000 });
    assert.equal(
      waitBlockers(global, { chain: ['opencode/free-a', 'opencode-go/free-b'], now: NOW }).length,
      1,
    );
  });

  it('ignores expired latches', () => {
    const latches = quota({ 'opencode/free-a': NOW - 1 });
    assert.deepEqual(waitBlockers(latches, { ref: 'opencode/free-a', now: NOW }), []);
    assert.deepEqual(waitBlockers(latches, { chain: ['opencode/free-a'], now: NOW }), []);
  });
});

describe('nextWaitWakeAt', () => {
  it('wakes immediately with nothing blocking', () => {
    assert.equal(nextWaitWakeAt([], NOW + 999999, NOW), NOW);
  });

  it('takes the earliest blocker expiry, never past the cap', () => {
    const blockers = [
      { ref: 'a', kind: 'rate-limit', until: NOW + 5000 },
      { ref: 'b', kind: 'rate-limit', until: NOW + 60000 },
    ];
    assert.equal(nextWaitWakeAt(blockers, NOW + 3600000, NOW), NOW + 5000);
    // Expiry beyond the cap collapses to the cap (give-up path).
    assert.equal(nextWaitWakeAt(blockers, NOW + 1000, NOW), NOW + 1000);
  });

  it('a blocker with no usable expiry waits for the cap', () => {
    const blockers = [{ ref: 'a', kind: 'latch', until: 0 }];
    assert.equal(nextWaitWakeAt(blockers, NOW + 7200000, NOW), NOW + 7200000);
  });
});

describe('formatWaitBlockers', () => {
  it('names the blockers and reports an empty set', () => {
    assert.equal(formatWaitBlockers([]), 'none recorded');
    assert.equal(
      formatWaitBlockers([
        { ref: 'opencode/free-a', kind: 'rate-limit', until: NOW },
        { ref: '*', kind: 'quota', until: NOW },
      ]),
      'opencode/free-a (rate-limit), * (quota)',
    );
  });
});

describe('wait cache files (one writer each)', () => {
  it('round-trips the plugin-owned wait state and clears it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-state-'));
    const sid = 'ses_abc-123';
    assert.equal(readWaitState(dir, sid), null, 'absent file reads as null');

    const state = {
      sessionID: sid, armed: true, ref: 'opencode/free-a', phase: 'armed',
      eligible: true, startedAt: NOW, deadline: NOW + 43200000, updatedAt: NOW,
    };
    assert.equal(writeWaitState(dir, sid, state), true);
    assert.deepEqual(readWaitState(dir, sid), state);

    // An unarmed document is never surfaced to the service view.
    writeWaitState(dir, sid, { ...state, armed: false });
    assert.equal(readWaitState(dir, sid), null);

    assert.equal(clearWaitState(dir, sid), true);
    assert.equal(readWaitState(dir, sid), null);
    assert.equal(clearWaitState(dir, sid), false, 'clearing twice is harmless');

    // Session ids are sanitized into the file name, never a path escape.
    assert.equal(
      waitStateFile(dir, '../evil'),
      path.join(dir, 'wait-___evil.json'),
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads the service-owned requests file and sanitizes missing/garbage', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-req-'));
    assert.deepEqual(readWaitRequests(dir), {}, 'missing file means no requests');

    fs.writeFileSync(
      waitRequestsFile(dir),
      JSON.stringify({
        ses_a: { armed: true, nonce: 'n1', ref: 'opencode/free-a', at: NOW },
        bad: 'not-an-object',
      }),
      'utf8',
    );
    assert.deepEqual(readWaitRequests(dir), {
      ses_a: { armed: true, nonce: 'n1', ref: 'opencode/free-a', at: NOW },
    });

    fs.writeFileSync(waitRequestsFile(dir), 'not json', 'utf8');
    assert.deepEqual(readWaitRequests(dir), {}, 'unreadable file reads as no requests');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('ships the 12h default cap', () => {
    assert.equal(DEFAULT_WAIT_MAX_MS, 12 * 60 * 60 * 1000);
  });
});
