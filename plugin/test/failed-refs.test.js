'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const v2 = require('../src/v2.js');
const {
  FAILED_REF_TTL_MS,
  MAX_REFS_PER_SESSION,
  MAX_SESSIONS,
  ledgerFile,
  readFailedRefs,
  readFailedRefKeys,
  recordFailedRef,
} = require('../src/shared/failed-refs');
const { seedCache, isolateAuth } = require('./helpers');

const CACHE = (dir) => path.join(dir, '.opencode', '.modelselect-cache');
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ms-failed-refs-'));

describe('failed-refs ledger', () => {
  it('expires after the TTL and prunes the file on read', () => {
    const dir = temp();
    try {
      const now = 1_000_000;
      recordFailedRef(dir, 's1', 'opencode/a', 'rate-limited', { now });
      assert.deepEqual(readFailedRefKeys(dir, 's1', now), ['opencode/a']);
      assert.deepEqual(readFailedRefKeys(dir, 's1', now + FAILED_REF_TTL_MS - 1), ['opencode/a']);
      assert.deepEqual(readFailedRefKeys(dir, 's1', now + FAILED_REF_TTL_MS + 1), []);
      assert.deepEqual(JSON.parse(fs.readFileSync(ledgerFile(dir), 'utf8')).sessions, {});
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('merges reasons, never duplicates refs, and caps refs/sessions oldest-first', () => {
    const dir = temp();
    try {
      const now = 2_000_000;
      recordFailedRef(dir, 's1', 'OpenCode/a', 'rate-limited', { now });
      recordFailedRef(dir, 's1', 'opencode/a', 'catalog-miss', { now: now + 1 });
      const list = readFailedRefs(dir, 's1', now + 2);
      assert.equal(list.length, 1);
      assert.equal(list[0].ref, 'opencode/a');
      assert.match(list[0].reason, /rate-limited/);
      assert.match(list[0].reason, /catalog-miss/);

      for (let i = 0; i < MAX_REFS_PER_SESSION + 5; i += 1) {
        recordFailedRef(dir, 's1', `opencode/m${i}`, 'rate-limited', { now: now + 10 + i });
      }
      const keys = readFailedRefKeys(dir, 's1', now + 20);
      assert.equal(keys.length, MAX_REFS_PER_SESSION);
      assert.ok(!keys.includes('opencode/m0'));
      assert.ok(keys.includes(`opencode/m${MAX_REFS_PER_SESSION + 4}`));

      for (let i = 0; i < MAX_SESSIONS + 3; i += 1) {
        recordFailedRef(dir, `s${i}`, 'opencode/z', 'rate-limited', { now: now + 100 + i });
      }
      const raw = JSON.parse(fs.readFileSync(ledgerFile(dir), 'utf8'));
      assert.equal(Object.keys(raw.sessions).length, MAX_SESSIONS);
      assert.ok(!('s0' in raw.sessions));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never throws on a corrupt or unwritable ledger', () => {
    const dir = temp();
    try {
      fs.writeFileSync(ledgerFile(dir), 'not json');
      assert.doesNotThrow(() => readFailedRefKeys(dir, 's1'));
      assert.doesNotThrow(() => recordFailedRef(dir, 's1', 'opencode/a', 'x'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('failed refs feed selection', () => {
  it('skips a ledger ref on the next prompt even with empty in-memory tried', async () => {
    const dir = temp();
    const restore = isolateAuth(dir);
    try {
      seedCache(dir, {
        'task-types': {
          code: {
            go: 'opencode-go/paid', free: 'opencode/b',
            ranked: [{ model: 'opencode/a', score: 99 }, { model: 'opencode/b', score: 90 }],
            free_ranked: [{ model: 'opencode/a', score: 99 }, { model: 'opencode/b', score: 90 }],
            go_ranked: [{ model: 'opencode-go/paid', score: 80 }],
          },
        },
      });
      fs.writeFileSync(path.join(CACHE(dir), 'provider-catalog-cache.json'), JSON.stringify({
        fetchedAt: Date.now(),
        catalog: { models: [
          { provider: 'opencode', id: 'a', canonical: 'a', blended_cost: 0, context: 200000 },
          { provider: 'opencode', id: 'b', canonical: 'b', blended_cost: 0, context: 200000 },
        ] },
      }));
      recordFailedRef(CACHE(dir), 's1', 'opencode/a', 'rate-limited');

      const hooks = {};
      const providers = new Map();
      for (const id of ['opencode', 'opencode-go']) {
        providers.set(id, {
          provider: { id, name: id, activation: 'enabled', settings: { baseURL: `https://example.test/${id}/v1` } },
          models: new Map(),
        });
      }
      const cleanup = await v2.setup({
        options: { tier: 'free', taskType: 'code' },
        location: { directory: dir },
        session: {
          async hook(name, cb) { hooks[name] = cb; },
          async switchModel() {},
          async synthetic() {},
          async prompt() {},
        },
        provider: {
          async transform(cb) {
            cb({
              get: (id) => providers.get(id),
              add: ({ info, models }) => providers.set(info.id, { provider: info, models: new Map(models.map((m) => [m.id, m])) }),
              remove: (id) => providers.delete(id),
              models: { set: (pid, models) => { const r = providers.get(pid); if (r) r.models = new Map(models.map((m) => [m.id, m])); } },
            });
          },
        },
      });
      try {
        await hooks.prompt({ sessionID: 's1', prompt: { text: 'turn after failure' } });
        await hooks.context({ sessionID: 's1', agent: 'code', model: VIRTUAL, messages: [] });
        const status = JSON.parse(fs.readFileSync(path.join(CACHE(dir), 'status-s1.json'), 'utf8'));
        assert.equal(status.model, 'opencode/b');
      } finally {
        await cleanup?.();
      }
    } finally {
      restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
