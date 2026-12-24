'use strict';

/**
 * Stateless hung-model budget: recently-timed-out refs are excluded from the
 * primary walk for a short TTL, sticky-first never resurrects them, rebuilds
 * re-apply the split, per-request timeouts never get re-added by the rate-limit
 * retry extension, and the fair-share denominator counts fresh candidates only.
 *
 * All tests use an injectable clock (real time + deterministic offset) so the
 * 2-minute TTL can be expired without waiting, while AbortSignal.timeout and
 * the rate-limit wait stay on real timers.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { startProxy, HEADER_PROVIDER, HEADER_MODEL } = require('../src/proxy');
const { markFreeQuota } = require('../src/shared/freequota');

const CACHE = (dir) => path.join(dir, '.opencode', '.modelselect-cache');
const SLOW_TTL_MS = 2 * 60 * 1000;

function injectableClock() {
  let offset = 0;
  return {
    now: () => Date.now() + offset,
    advance: (ms) => {
      offset += ms;
    },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function startStub(handler) {
  const hits = [];
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    let body = {};
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      // non-JSON: not used by these tests
    }
    const model = String(body.model ?? '');
    hits.push(model);
    await handler({ model, req, res, hits });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      server.unref?.();
      resolve({ hits, port: server.address().port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function jsonOk(res, payload = { ok: true }) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function rateLimited(res) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(429, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
}

function after(ms, fn) {
  return new Promise((resolve) => {
    setTimeout(() => {
      fn();
      resolve();
    }, ms);
  });
}

async function startTestProxy(stub, clock, extra = {}) {
  return startProxy({
    getUpstream: () => ({ baseURL: `http://127.0.0.1:${stub.port}/v1`, headers: {} }),
    getToken: () => '',
    verbose: false,
    isVirtualModel: (id) => id === 'auto-small',
    upstreamAttemptTimeoutMs: 25,
    statelessWalkDeadlineMs: 100000,
    statelessAttemptFloorMs: 1,
    clock: clock.now,
    ...extra,
  });
}

function statelessCall(port, virtualId = 'auto-small') {
  return fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: virtualId, prompt: 'name this session' }),
  });
}

function sessionCall(port, model) {
  return fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [HEADER_PROVIDER]: 'opencode',
      [HEADER_MODEL]: model,
    },
    body: JSON.stringify({ model: 'auto-small', messages: [] }),
  });
}

function ref(id) {
  return { providerID: 'opencode', id, endpointPath: null };
}

describe('stateless proxy: slow-ref budget', () => {
  it('excludes recently-timed-out refs from the primary walk and leaves the deferred tail untried on deadline exhaustion', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      // slow-1 and stall-2 hang; healthy-3 answers but must not be reached
      // in the exhaustion request. Advancing the injected clock on stall-2
      // deterministically exhausts the walk deadline without racing real timers.
      if (model === 'healthy-3') jsonOk(res);
      if (model === 'stall-2') clock.advance(100000);
    });
    let phase = 'warm';
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({
        // healthy-3 is absent in the exhaustion phase so sticky-first cannot
        // short-circuit the primary walk.
        chain: phase === 'warm'
          ? [ref('slow-1'), ref('healthy-3')]
          : [ref('slow-1'), ref('stall-2')],
      }),
    });
    try {
      const warm = await statelessCall(proxy.port);
      assert.equal(warm.status, 200, 'the warm-up walk reaches the healthy candidate');
      await warm.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1', 'healthy-3']);

      phase = 'exhaust';
      const at = stub.hits.length;
      // Only the fresh primary (stall-2) is walked: slow-1 is excluded from
      // the primary, and when its budget runs out the deadline stops the walk
      // before the deferred tail (slow-1) is tried.
      const exhausted = await statelessCall(proxy.port);
      await exhausted.text();
      assert.equal(exhausted.status, 502);
      assert.deepEqual(stub.hits.slice(at), ['stall-2'], 'deferred tail was left untried');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('retries a slow ref after the 2-minute TTL expires (lazy delete)', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'healthy-a' || model === 'healthy-b') jsonOk(res);
      // slow-1 hangs
    });
    let phase = 'warm';
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({
        // healthy-b on the expired call keeps sticky-first (healthy-a) out of
        // the chain, so a slow-1 first hit can only come from TTL expiry.
        chain: phase === 'expired'
          ? [ref('slow-1'), ref('healthy-b')]
          : [ref('slow-1'), ref('healthy-a')],
      }),
    });
    try {
      const first = await statelessCall(proxy.port);
      assert.equal(first.status, 200);
      await first.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1', 'healthy-a']);

      const excluded = await statelessCall(proxy.port);
      assert.equal(excluded.status, 200);
      await excluded.text();
      assert.deepEqual(stub.hits.slice(2), ['healthy-a'], 'slow-1 excluded while fresh');

      phase = 'expired';
      clock.advance(SLOW_TTL_MS + 1);
      const expired = await statelessCall(proxy.port);
      assert.equal(expired.status, 200);
      await expired.text();
      assert.deepEqual(stub.hits.slice(3), ['slow-1', 'healthy-b'], 'lazy-deleted after TTL');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('suppresses sticky-first when the last answering ref is recently slow', async () => {
    const clock = injectableClock();
    let phase = 'answer';
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'healthy' || (model === 'slow-1' && phase === 'answer')) jsonOk(res);
      // slow-1 hangs in the second/third phases
    });
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({
        chain: phase === 'answer' || phase === 'hang' ? [ref('slow-1')] : [ref('healthy'), ref('slow-1')],
      }),
    });
    try {
      // 1. slow-1 answers: it becomes lastStatelessRef for auto-small.
      const first = await statelessCall(proxy.port);
      assert.equal(first.status, 200);
      await first.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1']);

      // 2. slow-1 hangs alone: it is noted slow, lastStatelessRef stays slow-1.
      phase = 'hang';
      const second = await statelessCall(proxy.port);
      assert.equal(second.status, 502);
      await second.text();
      assert.deepEqual(stub.hits.slice(1), ['slow-1']);

      // 3. healthy is first in the chain. Without the sticky-first guard,
      //    lastStatelessRef=slow-1 would jump ahead of it despite being slow.
      phase = 'sticky';
      const third = await statelessCall(proxy.port);
      assert.equal(third.status, 200);
      await third.text();
      assert.deepEqual(stub.hits.slice(2), ['healthy'], 'sticky-first did not resurrect the hung ref');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('re-applies the slow split on a global-latch chain re-consult', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'limited') rateLimited(res);
      else if (model === 'healthy-warm' || model === 'healthy-rebuilt') jsonOk(res);
      // slow-1 hangs
    });
    let phase = 'warm';
    let resolves = 0;
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => {
        if (phase === 'warm') return { chain: [ref('slow-1'), ref('healthy-warm')] };
        resolves += 1;
        return resolves === 1
          ? { chain: [ref('limited'), ref('healthy-rebuilt')] }
          : { chain: [ref('slow-1'), ref('healthy-rebuilt')] };
      },
      onStatelessFailure: async () => {},
    });
    try {
      const warm = await statelessCall(proxy.port);
      assert.equal(warm.status, 200);
      await warm.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1', 'healthy-warm']);

      phase = 'test';
      const at = stub.hits.length;
      const r = await statelessCall(proxy.port);
      assert.equal(r.status, 200);
      await r.text();
      assert.equal(resolves, 2, 'the global latch triggered a re-consult');
      assert.deepEqual(
        stub.hits.slice(at),
        ['limited', 'healthy-rebuilt'],
        'the rebuilt chain re-applied the slow split instead of starting on slow-1',
      );
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('never re-adds a timed-out ref on the rate-limit retry extension', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-proxy-slow-rl-'));
    const clock = injectableClock();
    const stub = await startStub(async () => {
      // slow-1 hangs
    });
    const now = clock.now();
    markFreeQuota(CACHE(dir), {
      model: 'opencode/slow-1',
      kind: 'rate-limit',
      detail: 'http 429 (opencode/slow-1)',
      until: now + 80,
    }, now);
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({ chain: [ref('slow-1')] }),
      cacheDir: CACHE(dir),
      rateLimitRetryBudgetMs: 5000,
    });
    try {
      const started = Date.now();
      const r = await statelessCall(proxy.port);
      await r.text();
      assert.equal(r.status, 502);
      assert.ok(Date.now() - started >= 60, 'the rate-limit wait actually ran');
      assert.deepEqual(stub.hits, ['slow-1'], 'the timed-out trigger ref was not re-added');
    } finally {
      await proxy.close();
      await stub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not record a rate-limit verdict as a slow ref', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'limited') rateLimited(res);
      else if (model === 'healthy-1' || model === 'healthy-2') jsonOk(res);
    });
    let call = 0;
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({
        chain: [ref('limited'), ref(call === 1 ? 'healthy-1' : 'healthy-2')],
      }),
      onStatelessFailure: async () => {},
    });
    try {
      for (let i = 0; i < 2; i += 1) {
        call = i + 1;
        const r = await statelessCall(proxy.port);
        assert.equal(r.status, 200);
        await r.text();
      }
      assert.deepEqual(
        stub.hits,
        ['limited', 'healthy-1', 'limited', 'healthy-2'],
        'quota/limit latches are strictly separate from slow-ref state',
      );
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('divides the primary budget over fresh candidates only', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'healthy') jsonOk(res);
      else if (model === 'respond-600') await after(600, () => jsonOk(res));
      // slow-1 hangs
    });
    let phase = 'warm';
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({
        chain: phase === 'warm' ? [ref('slow-1'), ref('healthy')] : [ref('slow-1'), ref('respond-600')],
      }),
      // Primary has 1 candidate: fresh-only budget = min(800, 900) = 800ms,
      // enough for respond-600. Dividing by the deferred tail too would give
      // floor(900 / 2) = 450ms and abort it.
      upstreamAttemptTimeoutMs: 800,
      statelessWalkDeadlineMs: 900,
    });
    try {
      const warm = await statelessCall(proxy.port);
      assert.equal(warm.status, 200);
      await warm.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1', 'healthy']);

      phase = 'test';
      const at = stub.hits.length;
      const r = await statelessCall(proxy.port);
      assert.equal(r.status, 200, 'the fresh primary got its full attempt budget');
      await r.text();
      assert.deepEqual(stub.hits.slice(at), ['respond-600'], 'the deferred slow ref was not walked');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('applies the 5s per-attempt floor when the fair share is tiny', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'slow-answer') await after(200, () => jsonOk(res));
    });
    // Default floor (5000ms), not the 1ms test override: fair share would be
    // floor(60 / 3) = 20ms, but the 5s floor lets slow-answer finish at 200ms.
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({ chain: [ref('slow-answer'), ref('b'), ref('c')] }),
      upstreamAttemptTimeoutMs: 60000,
      statelessWalkDeadlineMs: 60,
      statelessAttemptFloorMs: 5000,
    });
    try {
      const r = await statelessCall(proxy.port);
      assert.equal(r.status, 200);
      await r.text();
      assert.deepEqual(stub.hits, ['slow-answer']);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('leaves session requests unbounded by stateless budgets and slow-ref state', async () => {
    const clock = injectableClock();
    const stub = await startStub(async ({ model, res }) => {
      if (model === 'healthy') jsonOk(res);
      else if (model === 'slow-1') await after(70, () => jsonOk(res, { ok: 'session' }));
    });
    const proxy = await startTestProxy(stub, clock, {
      resolveFallback: async () => ({ chain: [ref('slow-1'), ref('healthy')] }),
      upstreamAttemptTimeoutMs: 25,
      statelessWalkDeadlineMs: 60,
    });
    try {
      // First note slow-1 via a stateless timeout.
      const warm = await statelessCall(proxy.port);
      assert.equal(warm.status, 200);
      await warm.text();
      assert.deepEqual(stub.hits.slice(), ['slow-1', 'healthy']);

      // A stamped session request to the same ref has one attempt, no
      // per-attempt timeout and no slow-ref deferral: 70ms > 25ms answers.
      const at = stub.hits.length;
      const r = await sessionCall(proxy.port, 'slow-1');
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: 'session' });
      assert.deepEqual(stub.hits.slice(at), ['slow-1']);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});
