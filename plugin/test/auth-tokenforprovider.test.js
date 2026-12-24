'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  tokenForProvider,
  clearAuthCache,
  keyFromEntry,
} = require('../src/shared/auth');

let dir;
let saved;

function isolate(dir) {
  process.env.OPENCODE_AUTH_JSON = path.join(dir, 'auth.json');
  process.env.XDG_DATA_HOME = path.join(dir, 'data');
  process.env.HOME = dir;
  clearAuthCache();
}

function writeAuth(contents) {
  const file = path.join(dir, 'auth.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  clearAuthCache();
  return file;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-tp-'));
  saved = {
    OPENCODE_AUTH_JSON: process.env.OPENCODE_AUTH_JSON,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
    HOME: process.env.HOME,
  };
  delete process.env.OPENCODE_API_KEY;
  isolate(dir);
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  clearAuthCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('tokenForProvider auth checks', () => {
  it('skips expired tokens (exp seconds)', () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    writeAuth({ opencode: { type: 'api', key: 'sk-expired', exp: past } });
    assert.equal(tokenForProvider('opencode', '/v1/chat'), '');
  });

  it('skips expired tokens (expires_at ms)', () => {
    const past = Date.now() - 3600_000;
    writeAuth({ opencode: { type: 'api', key: 'sk-expired', expires_at: past } });
    assert.equal(tokenForProvider('opencode', '/v1/chat'), '');
  });

  it('accepts non-expired tokens', () => {
    const future = Math.floor(Date.now() / 1000) + 3600;
    writeAuth({ opencode: { type: 'api', key: 'sk-fresh', exp: future } });
    assert.equal(tokenForProvider('opencode', '/v1/chat'), 'sk-fresh');
  });

  it('legacy entry without exp/scope still works', () => {
    writeAuth({ opencode: { type: 'api', key: 'sk-legacy' } });
    assert.equal(tokenForProvider('opencode', '/v1/chat'), 'sk-legacy');
  });

  it('scope mismatch is skipped (keyFromEntry context)', () => {
    const entry = { type: 'api', key: 'sk-scoped', scope: 'read' };
    assert.equal(keyFromEntry(entry, { scopes: ['write'] }), '');
    assert.equal(keyFromEntry(entry, { scopes: ['read'] }), 'sk-scoped');
  });

  it('provider affinity: token intended for different provider not selected', () => {
    writeAuth({
      'other-provider': { type: 'api', key: 'sk-other', provider: 'other-provider' },
      opencode: { type: 'api', key: 'sk-zen' },
    });
    assert.equal(tokenForProvider('opencode', '/v1/chat'), 'sk-zen');
  });

  it('audience mismatch is skipped (keyFromEntry context)', () => {
    const entry = { type: 'api', key: 'sk-aud', audience: 'other-endpoint' };
    assert.equal(keyFromEntry(entry, { endpointPath: '/v1/chat' }), '');
  });
});