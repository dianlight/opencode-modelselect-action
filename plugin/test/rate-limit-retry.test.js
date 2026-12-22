'use strict';

/**
 * Bounded rate-limit wait-and-retry when a chain exhausts:
 * - pure parsing/planning of trigger refs in rate-limit end order
 * - total sleep budget (default 5 min, configurable)
 * - clearing consumed latch keys so the trigger ref can be retried
 * - session failover (v2.js) and stateless proxy (proxy.js) integration
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const v2 = require('../src/v2.js');
const { startProxy } = require('../src/proxy.js');
const { seedCache, isolateAuth } = require('./helpers');
const { markFreeQuota, readFreeQuota, isFreeQuotaFresh } = require('../src/shared/freequota');
const { recordFailedRef, readFailedRefKeys, unmarkFailedRef } = require('../src/shared/failed-refs');
const {
  DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS,
  parseTriggerRef,
  collectRateLimitRetries,
  planRateLimitRetries,
  waitAndPlanRateLimitRetries,
} = require('../src/shared/rate-limit-retry');
const { SHARED_RATE_LIMIT_TTL_MS } = require('../src/shared/core/free-quota');

const CACHE = (dir) => path.join(dir, '.opencode', '.modelselect-cache');
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };
const CONFIG = {
  'task-types': {
    review: {
      go: 'opencode-go/free-b',
      free: 'opencode/free-a',
      ranked: [
        { model: 'opencode/free-a', score: 95 },
        { model: 'opencode-go/free-b', score: 90 },
      ],
    },
  },
};
const CATALOG = {
  providers: { opencode: {}, 'opencode-go': {} },
  models: [
    { provider: 'opencode', id: 'free-a', canonical: 'free-a', blended_cost: 0, context: 200000 },
    { provider: 'opencode-go', id: 'free-b', canonical: 'free-b', blended_cost: 0, context: 200000 },
  ],
};

function seed(dir) {
  seedCache(dir, CONFIG);
  fs.writeFileSync(
    path.join(CACHE(dir), 'provider-catalog-cache.json'),
    JSON.stringify({ fetchedAt: Date.now(), catalog: CATALOG }),
  );
}

describe('rate-limit wait-and-retry (pure)', () => {
  it('defaults to a 10 minute total sleep budget (the shared 429 window)', () => {
    assert.equal(DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS, SHARED_RATE_LIMIT_TTL_MS);
    assert.equal(DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS, 10 * 60 * 1000);
  });

  it('parses the trigger ref from a latch detail (parenthesized or bare)', () => {
    assert.equal(
      parseTriggerRef('http 429 (orcarouter/deepseek/deepseek-v4-flash-free)'),
      'orcarouter/deepseek/deepseek-v4-flash-free',
    );
    assert.equal(parseTriggerRef('stateless auto-small 429 (opencode/a)'), 'opencode/a');
    assert.equal(parseTriggerRef('http 429 (opencode/a) upstream note'), 'opencode/a');
    assert.equal(parseTriggerRef('429 on orcarouter/deepseek/deepseek-v4-flash-free'), 'orcarouter/deepseek/deepseek-v4-flash-free');
    assert.equal(parseTriggerRef('upstream https://opencode.ai/zen/v1/models failed'), '');
    assert.equal(parseTriggerRef('/inference/custom/opencode/a'), '');
    assert.equal(parseTriggerRef('http 429'), '');
    assert.equal(parseTriggerRef('http 429 (not a ref)'), '');
  });

  it('collects fresh rate-limit trigger refs in expiry order and dedupes', () => {
    const now = 1000000;
    const raw = {
      version: 2,
      models: {
        '*': { at: now, until: now + 60000, kind: 'rate-limit', detail: 'http 429 (opencode/late)' },
        'opencode/early': { at: now, until: now + 20000, kind: 'rate-limit', detail: 'http 429' },
        'opencode/dup': { at: now, until: now + 10000, kind: 'rate-limit', detail: 'http 429 (opencode/early)' },
        'opencode/expired': { at: now - 20000, until: now - 1, kind: 'rate-limit', detail: 'http 429 (opencode/old)' },
        'opencode/paid': { at: now, until: now + 5000, kind: 'paid-limit', detail: 'http 402 (opencode/paid)' },
        '*2': { at: now, until: now + 30000, kind: 'rate-limit', detail: 'http 429 (opencode/middle)' },
      },
    };
    const got = collectRateLimitRetries(raw, now);
    assert.deepEqual(got.map((e) => e.ref), ['opencode/early', 'opencode/middle', 'opencode/late']);
    assert.deepEqual(got[0].keys, ['opencode/early', 'opencode/dup']);
  });

  it('prefers an explicit triggerRef field over detail text (truncation-safe)', () => {
    const now = 1000000;
    const raw = {
      version: 2,
      models: {
        '*': {
          at: now,
          until: now + 60000,
          kind: 'rate-limit',
          detail: 'http 429 upstream error truncated at 200 chars (orcarouter/de',
          triggerRef: 'orcarouter/deepseek/deepseek-v4-flash-free',
        },
      },
    };
    assert.deepEqual(collectRateLimitRetries(raw, now).map((e) => e.ref), [
      'orcarouter/deepseek/deepseek-v4-flash-free',
    ]);
  });

  it('waits each ref fully in expiry order and stops when the next wait would exceed the budget', () => {
    const now = 1000000;
    const entries = [
      { ref: 'a/one', until: now + 1000, keys: ['a/one'] },
      { ref: 'a/two', until: now + 4000, keys: ['a/two'] },
      { ref: 'a/three', until: now + 600000, keys: ['a/three'] },
    ];
    const plan = planRateLimitRetries(entries, now, 5000);
    assert.deepEqual(plan.map((p) => p.ref), ['a/one', 'a/two']);
    assert.deepEqual(plan.map((p) => p.sleepMs), [1000, 3000]);
    assert.equal(plan.reduce((s, p) => s + p.sleepMs, 0), 4000);
  });
});

describe('rate-limit wait-and-retry (latch I/O)', () => {
  it('sleeps in expiry order, clears only consumed latch keys, and returns trigger refs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-'));
    try {
      const now = Date.now();
      markFreeQuota(CACHE(dir), {
        model: null,
        kind: 'rate-limit',
        detail: 'http 429 (orcarouter/deepseek/deepseek-v4-flash-free)',
        until: now + 25,
      }, now);
      markFreeQuota(CACHE(dir), {
        model: 'opencode/keep',
        kind: 'paid-limit',
        detail: 'http 402',
      }, now);
      const sleeps = [];
      const out = await waitAndPlanRateLimitRetries(CACHE(dir), {
        now,
        budgetMs: 100,
        sleep: async (ms) => { sleeps.push(ms); },
      });
      assert.deepEqual(out.refs, ['orcarouter/deepseek/deepseek-v4-flash-free']);
      assert.deepEqual(sleeps, [25]);
      assert.equal(isFreeQuotaFresh(CACHE(dir), now + 25, 'opencode/other'), false);
      assert.equal(isFreeQuotaFresh(CACHE(dir), now + 25, 'opencode/keep'), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not sleep or clear a latch whose full wait exceeds the budget', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-budget-'));
    try {
      const now = Date.now();
      markFreeQuota(CACHE(dir), {
        model: null,
        kind: 'rate-limit',
        detail: 'http 429 (orcarouter/deepseek/deepseek-v4-flash-free)',
        ttlMs: SHARED_RATE_LIMIT_TTL_MS,
      }, now);
      const sleeps = [];
      const out = await waitAndPlanRateLimitRetries(CACHE(dir), {
        now,
        budgetMs: 40,
        sleep: async (ms) => { sleeps.push(ms); },
      });
      assert.deepEqual(out.refs, [], 'never retry a still-limited ref early');
      assert.deepEqual(sleeps, []);
      assert.equal(readFreeQuota(CACHE(dir)).models['*'].kind, 'rate-limit', 'latch preserved');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sleeps the full short wait when it fits the budget', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-fits-'));
    try {
      const now = Date.now();
      markFreeQuota(CACHE(dir), {
        model: null,
        kind: 'rate-limit',
        detail: 'http 429 (orcarouter/deepseek/deepseek-v4-flash-free)',
        until: now + 35,
      }, now);
      const sleeps = [];
      const out = await waitAndPlanRateLimitRetries(CACHE(dir), {
        now,
        budgetMs: 500,
        sleep: async (ms) => { sleeps.push(ms); },
      });
      assert.deepEqual(out.refs, ['orcarouter/deepseek/deepseek-v4-flash-free']);
      assert.deepEqual(sleeps, [35]);
      assert.equal(readFreeQuota(CACHE(dir)).models['*'], undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stores triggerRef on the latch and preserves it across rewrites and clears', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-trigger-'));
    try {
      const now = Date.now();
      markFreeQuota(CACHE(dir), {
        model: null,
        kind: 'rate-limit',
        detail: 'http 429 (orcarouter/deepseek/deepseek-v4-flash-free)',
        triggerRef: 'orcarouter/deepseek/deepseek-v4-flash-free',
        until: now + 600000,
      }, now);
      markFreeQuota(CACHE(dir), {
        model: 'opencode/other',
        kind: 'paid-limit',
        detail: 'http 402',
      }, now + 1000);
      const raw = readFreeQuota(CACHE(dir));
      assert.equal(raw.models['*'].triggerRef, 'orcarouter/deepseek/deepseek-v4-flash-free');
      const { clearFreeQuotaKeys } = require('../src/shared/freequota');
      clearFreeQuotaKeys(CACHE(dir), ['opencode/other'], now + 1000);
      assert.equal(readFreeQuota(CACHE(dir)).models['*'].triggerRef, 'orcarouter/deepseek/deepseek-v4-flash-free');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('unmarks one failed ref from a session ledger', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-ledger-'));
    try {
      recordFailedRef(CACHE(dir), 's1', 'opencode/a', 'rate-limited');
      recordFailedRef(CACHE(dir), 's1', 'opencode/b', 'exhausted');
      assert.equal(unmarkFailedRef(CACHE(dir), 's1', 'opencode/a'), true);
      assert.deepEqual(readFailedRefKeys(CACHE(dir), 's1'), ['opencode/b']);
      assert.equal(unmarkFailedRef(CACHE(dir), 's1', 'opencode/a'), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

async function setupV2(dir, options = {}) {
  seed(dir);
  const seen = { switches: [], synthetics: [] };
  const fakeCtx = {
    options: { tier: 'free', taskType: 'review', ...options },
    location: { directory: dir },
    session: {
      async hook(name, cb) { seen[name] = cb; },
      async switchModel(input) { seen.switches.push(input); },
    },
    command: {
      async transform(cb) {
        const editor = { add: (def) => { if (def?.id === 'modelselect') seen.commandExecute = def.execute; } };
        await cb(editor);
      },
    },
  };
  await v2.setup(fakeCtx);
  return seen;
}

describe('rate-limit wait-and-retry (session failover)', () => {
  it('waits until the rate limit ends and retries the trigger ref at chain exhaustion', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-v2-'));
    const restore = isolateAuth(dir);
    try {
      const seen = await setupV2(dir, { rateLimitRetryBudgetMs: 200 });
      // First candidate hits a shared 429; detail names the trigger ref.
      await seen['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: new Response('rate limited', { status: 429 }),
      });
      assert.equal(isFreeQuotaFresh(CACHE(dir), undefined, 'opencode/free-a'), true);
      assert.equal(readFreeQuota(CACHE(dir)).models['*'].triggerRef, 'opencode/free-a', 'writer stored explicit triggerRef');
      // Shorten the shared 429 window in the cache file so the test waits a
      // few ms instead of 10m (markFreeQuota deliberately never shortens).
      const latchFile = path.join(CACHE(dir), 'free-quota.json');
      const latchRaw = JSON.parse(fs.readFileSync(latchFile, 'utf8'));
      latchRaw.models['*'].until = Date.now() + 60;
      fs.writeFileSync(latchFile, JSON.stringify(latchRaw), 'utf8');
      const retry1 = { sessionID: 's1', model: { providerID: 'opencode', id: 'free-a' }, decision: { retry: false } };
      await seen.retry(retry1);
      assert.deepEqual(retry1.decision, { retry: true, delay: 0 });
      // Second candidate also fails, exhausting the chain.
      await seen['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'free-b' },
        response: new Response('quota', { status: 402 }),
      });
      const retry2 = { sessionID: 's1', model: { providerID: 'opencode-go', id: 'free-b' }, decision: { retry: false } };
      const started = Date.now();
      await seen.retry(retry2);
      assert.ok(Date.now() - started >= 15, 'waited out the short latch');
      // Explicit session: switchModel lands the retry on the exact trigger ref.
      assert.ok(
        seen.switches.some((s) => s.model.providerID === 'opencode' && s.model.id === 'free-a'),
        `expected switch back to trigger ref, got ${JSON.stringify(seen.switches)}`,
      );
      assert.deepEqual(retry2.decision, { retry: true, delay: 0 });
      assert.equal(isFreeQuotaFresh(CACHE(dir), undefined, 'opencode/free-a'), false, 'consumed latch cleared');
    } finally {
      restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not wait when rateLimitRetryBudgetMs is 0', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-v2-off-'));
    const restore = isolateAuth(dir);
    try {
      const seen = await setupV2(dir, { rateLimitRetryBudgetMs: 0 });
      await seen['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode', id: 'free-a' },
        response: new Response('rate limited', { status: 429 }),
      });
      const retry1 = { sessionID: 's1', model: { providerID: 'opencode', id: 'free-a' }, decision: { retry: false } };
      await seen.retry(retry1);
      await seen['http.response']({
        kind: 'primary',
        sessionID: 's1',
        model: { providerID: 'opencode-go', id: 'free-b' },
        response: new Response('quota', { status: 402 }),
      });
      const retry2 = { sessionID: 's1', model: { providerID: 'opencode-go', id: 'free-b' }, decision: { retry: false } };
      await seen.retry(retry2);
      assert.equal(retry2.decision.retry, false, 'terminal error surfaces without a wait');
      assert.equal(isFreeQuotaFresh(CACHE(dir), undefined, 'opencode/free-a'), true);
    } finally {
      restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('rate-limit wait-and-retry (stateless proxy)', () => {
  it('waits and retries the trigger ref after a stateless chain exhausts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-rlr-proxy-'));
    const restore = isolateAuth(dir);
    try {
      seed(dir);
      const now = Date.now();
      markFreeQuota(CACHE(dir), {
        model: null,
        kind: 'rate-limit',
        detail: 'http 429 (opencode/free-a)',
        until: now + 500,
      }, now);
      const hits = [];
      const upstream = await new Promise((resolve) => {
        const srv = require('node:http').createServer((req, res) => {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', () => {
            const model = JSON.parse(body || '{}').model || 'opencode/free-a';
            hits.push(model);
            const isTrigger = model === 'free-a';
            res.writeHead(isTrigger ? 200 : 429, { 'content-type': 'application/json' });
            res.end(JSON.stringify(isTrigger ? { ok: true } : { error: { message: 'rate limited' } }));
          });
        });
        srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
      });
      const proxy = await startProxy({
        getUpstream: () => ({ baseURL: `http://127.0.0.1:${upstream.port}` }),
        getToken: () => '',
        resolveFallback: async () => ({
          providerID: 'opencode-go',
          id: 'free-b',
          // The shared latch blocks `free-a` from the initial chain; only the
          // trigger ref named in its detail is retried after the wait.
          chain: [{ providerID: 'opencode-go', id: 'free-b', endpointPath: null }],
        }),
        isVirtualModel: (id) => id === 'auto-small',
        cacheDir: CACHE(dir),
        rateLimitRetryBudgetMs: 1000,
        verbose: false,
      });
      try {
        const started = Date.now();
        const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto-small', messages: [] }),
        });
        assert.equal(r.status, 200, `the retried trigger ref answered (hits=${JSON.stringify(hits)})`);
        assert.ok(Date.now() - started >= 100, 'waited until the rate limit ended');
        assert.deepEqual(hits, ['free-b', 'free-a'], 'waited then retried ONLY the trigger ref');
        assert.equal(isFreeQuotaFresh(CACHE(dir), undefined, 'opencode/free-a'), false);
      } finally {
        await proxy.close();
        await new Promise((resolve) => upstream.srv.close(resolve));
      }
    } finally {
      restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
