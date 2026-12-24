'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  EXCLUSION_MAX_EVENTS,
  EXCLUSION_MAX_REFS,
  EXCLUSION_BODY_MAX,
  EXCLUSION_DEFAULT_TTL_MS,
  exclusionFor,
  exclusionEntries,
  formatExclusionLog,
  recordExclusionEntry,
  redactLog,
} = require('../src/shared/core/exclusion-log');
const {
  exclusionLogFile,
  readExclusions,
  recordExclusion,
} = require('../src/shared/exclusion-log');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ms-exclusion-'));

describe('exclusion log (pure)', () => {
  it('merges events per ref, keeps the first at and caps the event list', () => {
    const now = 1_000_000;
    let raw = null;
    for (let i = 0; i < EXCLUSION_MAX_EVENTS + 3; i += 1) {
      raw = recordExclusionEntry(raw, {
        ref: 'OpenCode/m1',
        kind: 'rate-limit',
        status: 429,
        source: 'http.response',
        body: 'body ' + i,
      }, now + i);
    }
    const entries = exclusionEntries(raw);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].ref, 'opencode/m1');
    assert.equal(entries[0].at, now);
    assert.equal(entries[0].count, EXCLUSION_MAX_EVENTS + 3);
    assert.equal(entries[0].events.length, EXCLUSION_MAX_EVENTS);
    assert.match(entries[0].events.at(-1).body, /body \d+$/);
  });

  it('expires entries after the window', () => {
    const now = 2_000_000;
    const raw = recordExclusionEntry(null, { ref: 'opencode/a', kind: 'error' }, now);
    assert.ok(exclusionFor(raw, 'opencode/a', now + 1));
    assert.equal(exclusionFor(raw, 'opencode/a', now + EXCLUSION_DEFAULT_TTL_MS + 1), null);
  });

  it('honours a longer latch window', () => {
    const now = 3_000_000;
    const until = now + 12 * 60 * 60 * 1000;
    const raw = recordExclusionEntry(null, { ref: 'opencode/a', kind: 'free-exhausted', until }, now);
    assert.ok(exclusionFor(raw, 'opencode/a', until - 1));
    assert.equal(exclusionFor(raw, 'opencode/a', until + 1), null);
  });

  it('caps refs oldest-first', () => {
    let raw = null;
    for (let i = 0; i < EXCLUSION_MAX_REFS + 5; i += 1) {
      raw = recordExclusionEntry(raw, { ref: `opencode/m${i}` }, 4_000_000 + i);
    }
    const entries = exclusionEntries(raw);
    assert.equal(entries.length, EXCLUSION_MAX_REFS);
    assert.equal(entries.some((e) => e.ref === 'opencode/m0'), false);
  });

  it('redacts credentials and truncates the body', () => {
    const long = 'x'.repeat(EXCLUSION_BODY_MAX * 2);
    const raw = recordExclusionEntry(null, {
      ref: 'opencode/a',
      body: 'Authorization: Bearer abcdefghijklmnop sk-1234567890abcdef ' + long,
    }, 5_000_000);
    const body = exclusionEntries(raw)[0].events[0].body;
    assert.doesNotMatch(body, /abcdefghijklmnop/);
    assert.doesNotMatch(body, /sk-1234567890/);
    assert.ok(body.length <= EXCLUSION_BODY_MAX);
  });

  it('formats the copy-ready log with cause and events', () => {
    const now = 6_000_000;
    const raw = recordExclusionEntry(null, {
      ref: 'opencode/a',
      kind: 'rate-limit',
      status: 429,
      source: 'http.response',
      body: 'slow down',
    }, now);
    const text = formatExclusionLog(exclusionEntries(raw)[0], { gate: 'latch', now: now + 1000 });
    assert.match(text, /model: opencode\/a/);
    assert.match(text, /cause: rate-limit · gate: free-quota latch/);
    assert.match(text, /status: HTTP 429/);
    assert.match(text, /body:\nslow down/);
    assert.match(text, /retry in/);
  });

  it('reports an un-gated failure as an evidence window, not a quota countdown', () => {
    const now = 6_000_000;
    const raw = recordExclusionEntry(null, {
      ref: 'opencode/a',
      kind: 'unknown',
      status: 403,
      source: 'retry',
      message: 'Provider request failed with HTTP 403',
    }, now);
    const text = formatExclusionLog(exclusionEntries(raw)[0], { gate: '', now: now + 1000 });
    assert.match(text, /cause: unknown/);
    assert.doesNotMatch(text, /gate: free-quota latch/);
    assert.doesNotMatch(text, /retry in/);
    assert.match(text, /evidence until: .* \(log kept for 59m 59s\)/);
  });

  it('uses the real shared-backoff deadline instead of the 1h evidence window', () => {
    const now = 6_000_000;
    const raw = recordExclusionEntry(null, {
      ref: 'opencode/a',
      kind: 'transport',
      status: 503,
      source: 'retry',
    }, now);
    const text = formatExclusionLog(exclusionEntries(raw)[0], {
      gate: 'shared-backoff',
      latch: { kind: 'rate-limit', until: now + 9 * 60 * 1000 },
      now: now + 1000,
    });
    assert.match(text, /cause: transport · gate: shared 429 backoff/);
    assert.match(text, /expires: .* \(retry in 8m 59s\)/);
    assert.match(text, /evidence until: /);
    assert.doesNotMatch(text, /retry in 5[89]m/);
  });

  it('never throws on garbage', () => {
    assert.deepEqual(exclusionEntries({ entries: [null, 3, { ref: '' }] }), []);
    assert.equal(redactLog(null), '');
    assert.equal(exclusionFor(null, null, null), null);
  });

  it('redacts credential headers (case-insensitive)', () => {
    const headers = [
      'Authorization: Bearer abcdefghijklmnopqrst',
      'x-api-key: sk-1234567890abcdef',
      'api-key: secretvalue123456',
      'Cookie: sessionid=abc123456789',
      'Set-Cookie: foo=bar123456789',
      'X-Auth-Token: tokentokentoken',
      'X-Goog-Api-Key: googkey12345678',
      'X-Amz-Security-Token: amztoken12345678',
      'OpenRouter-Api-Key: orkey12345678',
      'X-OpenRouter-Foo: orfoo12345678',
      'Anthropic-Api-Key: anthkey12345678',
      'X-Anthropic-Api-Key: xanthkey12345678',
    ].join('\n');
    const out = redactLog(headers);
    for (const secret of ['abcdefghijklmnopqrst','sk-1234567890abcdef','secretvalue123456','sessionid=abc123456789','foo=bar123456789','tokentokentoken','googkey12345678','amztoken12345678','orkey12345678','orfoo12345678','anthkey12345678','xanthkey12345678']) {
      assert.doesNotMatch(out, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')));
    }
  });

  it('redacts JSON body secret fields including nested and stringified', () => {
    const payload = {
      model: 'gpt-4',
      status: 400,
      authorization: 'Bearer topsecretvalue123',
      apiKey: 'ak-1234567890',
      api_key: 'underscorekey12345',
      access_token: 'accesssecret12345',
      refresh_token: 'refreshsecret12345',
      token: 'plainsecret12345',
      secret: 'shhhhsecret12345',
      password: 'p4ssw0rdsecret123',
      cookie: 'session=abc123456789',
      nested: { authorization: 'Bearer nestedsecret123', 'x-api-key': 'nestedkey12345678' },
      body: JSON.stringify({ refresh_token: 'stringifiedsecret123', password: 'stringifiedpw12345' }),
      message: 'request failed',
    };
    const out = redactLog(JSON.stringify(payload));
    for (const secret of ['topsecretvalue123','ak-1234567890','underscorekey12345','accesssecret12345','refreshsecret12345','plainsecret12345','shhhhsecret12345','p4ssw0rdsecret123','session=abc123456789','nestedsecret123','nestedkey12345678','stringifiedsecret123','stringifiedpw12345']) {
      assert.doesNotMatch(out, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')));
    }
    assert.match(out, /gpt-4/);
    assert.match(out, /request failed/);
  });

  it('preserves diagnostic fields and 2048 cap', () => {
    const long = 'x'.repeat(EXCLUSION_BODY_MAX * 2);
    const raw = recordExclusionEntry(null, { ref: 'opencode/a', body: 'Authorization: Bearer abcdefghijklmnop ' + long, status: 429 }, 5_000_000);
    const body = exclusionEntries(raw)[0].events[0].body;
    assert.doesNotMatch(body, /abcdefghijklmnop/);
    assert.ok(body.length <= EXCLUSION_BODY_MAX);
  });
});

describe('exclusion log writer', () => {
  it('persists merged entries and reads only fresh ones', () => {
    const dir = temp();
    try {
      const now = 7_000_000;
      recordExclusion(dir, { ref: 'opencode/a', kind: 'rate-limit', status: 429, body: 'too many' }, now);
      recordExclusion(dir, { ref: 'opencode/a', kind: 'rate-limit', status: 429, body: 'still' }, now + 1);
      const fresh = readExclusions(dir, now + 2);
      assert.equal(fresh.length, 1);
      assert.equal(fresh[0].count, 2);
      assert.match(fs.readFileSync(exclusionLogFile(dir), 'utf8'), /too many/);
      assert.deepEqual(readExclusions(dir, now + EXCLUSION_DEFAULT_TTL_MS + 2), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores an absent cache dir without throwing', () => {
    assert.equal(recordExclusion('', { ref: 'opencode/a' }), null);
    assert.deepEqual(readExclusions(path.join(os.tmpdir(), 'ms-exclusion-missing')), []);
  });
});
