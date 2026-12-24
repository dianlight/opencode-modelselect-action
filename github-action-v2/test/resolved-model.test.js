'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  probeModelAccess,
  probeRejection,
  resolveModelAccess,
  resolvedModel,
  PROBE_CONCURRENCY,
  TIMEOUTS,
} = require('../src/index.js');

/** Resolve after `ms`, or early with 'aborted' when `signal` fires. */
function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve('aborted');
      return;
    }
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      resolve('aborted');
    };
    timer = setTimeout(() => {
      cleanup();
      resolve('done');
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

describe('bounded-concurrency model access resolution', () => {
  it('uses the configured 8s per-probe timeout, 30s global deadline and concurrency 3', () => {
    assert.equal(TIMEOUTS.probe, 8000);
    assert.equal(TIMEOUTS.probeDeadline, 30000);
    assert.equal(PROBE_CONCURRENCY, 3);
  });

  it('preserves chain order so an earlier winner beats a faster later candidate', async () => {
    const started = [];
    const warnings = [];
    const probe = async (model, _token, { signal }) => {
      started.push(model);
      if (model === 'A') {
        await delay(20, signal);
        return { ok: false, status: 429 };
      }
      if (model === 'B') {
        await delay(60, signal);
        return { ok: true };
      }
      await delay(5, signal); // C resolves first, but is later in the chain
      return { ok: true };
    };
    const res = await resolveModelAccess(['A', 'B', 'C'], 'tok', {
      probe,
      warn: (m) => warnings.push(m),
    });
    assert.equal(res.model, 'B');
    assert.equal(res.timedOut, false);
    assert.deepEqual(started, ['A', 'B', 'C']);
    assert.deepEqual(res.checked, [{ ref: 'A', reason: 'rate-limited (HTTP 429)' }]);
    assert.deepEqual(warnings, [
      "Model 'A' was rejected by the access probe (rate-limited (HTTP 429)); trying the next chain candidate.",
    ]);
  });

  it('caps in-flight probes at 3 and still checks the whole chain', async () => {
    let active = 0;
    let maxActive = 0;
    const started = [];
    const chain = Array.from({ length: 8 }, (_, i) => `prov/m${i}`);
    const probe = async (model, _token, { signal }) => {
      started.push(model);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await delay(5, signal);
      active -= 1;
      return { ok: false, status: 404 };
    };
    const res = await resolveModelAccess(chain, 'tok', { probe, warn: () => {} });
    assert.equal(maxActive, 3);
    assert.deepEqual(started, chain);
    assert.equal(res.model, null);
    assert.equal(res.timedOut, false);
    assert.equal(res.checked.length, chain.length);
    assert.equal(res.checked[0].reason, 'model not found (HTTP 404)');
  });

  it('aborts remaining in-flight probes on a winner and drains them before returning', async () => {
    const events = [];
    const probe = async (model, _token, { signal }) => {
      events.push({ type: 'start', model });
      const outcome = await delay(model === 'A' ? 10 : 200, signal);
      events.push({ type: 'end', model, outcome, aborted: signal.aborted });
      return outcome === 'aborted' ? { cancelled: true } : { ok: true };
    };
    const res = await resolveModelAccess(['A', 'B', 'C', 'D', 'E'], 'tok', { probe });
    assert.equal(res.model, 'A');
    assert.equal(res.timedOut, false);
    assert.deepEqual(events.filter((e) => e.type === 'start').map((e) => e.model), ['A', 'B', 'C']);
    // All launched probes are settled before resolveModelAccess returns.
    assert.deepEqual(events.filter((e) => e.type === 'end').map((e) => e.model), ['A', 'B', 'C']);
    for (const model of ['B', 'C']) {
      const end = events.find((e) => e.type === 'end' && e.model === model);
      assert.equal(end.aborted, true, `${model} was aborted`);
      assert.equal(end.outcome, 'aborted');
    }
  });

  it('fails over on a per-probe timeout', async () => {
    const fetchImpl = async (_url, init) => {
      const model = JSON.parse(init.body).model;
      if (model === 'a') {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            { once: true },
          );
        });
      }
      return { ok: true, status: 200 };
    };
    const timedOut = await probeModelAccess('prov/a', 'tok', { fetchImpl, timeoutMs: 25 });
    assert.deepEqual(timedOut, { ok: false, status: 'timeout' });
    assert.equal(probeRejection(timedOut), 'probe timed out');

    const warnings = [];
    const res = await resolveModelAccess(['prov/a', 'prov/b'], 'tok', {
      probe: (model, token, opts) => probeModelAccess(model, token, { ...opts, fetchImpl }),
      probeTimeoutMs: 25,
      globalTimeoutMs: 500,
      warn: (m) => warnings.push(m),
    });
    assert.equal(res.model, 'prov/b');
    assert.equal(res.timedOut, false);
    assert.deepEqual(res.checked, [{ ref: 'prov/a', reason: 'probe timed out' }]);
    assert.match(warnings[0], /probe timed out/);
  });

  it('fails closed on the global deadline instead of picking a later candidate', async () => {
    const aborted = [];
    const warnings = [];
    const probe = async (model, _token, { signal }) => {
      const outcome = await delay(1000, signal);
      aborted.push(model);
      return outcome === 'aborted' ? { cancelled: true } : { ok: true };
    };
    const res = await resolveModelAccess(['A', 'B', 'C', 'D'], 'tok', {
      probe,
      globalTimeoutMs: 30,
      probeTimeoutMs: 500,
      warn: (m) => warnings.push(m),
    });
    assert.equal(res.model, null);
    assert.equal(res.timedOut, true);
    assert.deepEqual(aborted.sort(), ['A', 'B', 'C']);
    assert.deepEqual(warnings, []);
  });

  it('surfaces a fatal error from resolvedModel on the global deadline', async () => {
    const env = {
      INPUT_MODEL: process.env.INPUT_MODEL,
      'INPUT_PROBE-MODEL-ACCESS': process.env['INPUT_PROBE-MODEL-ACCESS'],
      'INPUT_OPENCODE-TOKEN': process.env['INPUT_OPENCODE-TOKEN'],
    };
    const realExit = process.exit;
    const realError = console.error;
    const errors = [];
    delete process.env.INPUT_MODEL;
    process.env['INPUT_PROBE-MODEL-ACCESS'] = 'true';
    process.env['INPUT_OPENCODE-TOKEN'] = 'tok';
    process.exit = (code) => {
      throw Object.assign(new Error('process.exit'), { code });
    };
    console.error = (...args) => errors.push(args.join(' '));
    try {
      await assert.rejects(
        () => resolvedModel({
          preselect: () => ({ model: 'A', chain: ['A', 'B', 'C'] }),
          probe: (_model, _token, { signal }) => delay(1000, signal).then((o) => ({ cancelled: o === 'aborted' })),
          probeTimeoutMs: 500,
          globalTimeoutMs: 30,
          warn: () => {},
        }),
        (err) => err.code === 1,
      );
      assert.match(errors.join('\n'), /::error::Model access probe timed out after 30ms; no model resolved\./);
    } finally {
      process.exit = realExit;
      console.error = realError;
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('fails open on a genuine probe network error', async () => {
    const fetchImpl = async () => {
      throw new Error('ECONNRESET');
    };
    assert.deepEqual(await probeModelAccess('prov/a', 'tok', { fetchImpl }), { ok: true });
    assert.deepEqual(
      await probeModelAccess('prov/a', 'tok', { fetchImpl: async () => ({ ok: false, status: 500 }) }),
      { ok: true },
    );

    const warnings = [];
    const probe = async (model) => {
      if (model === 'A') throw new Error('ECONNRESET');
      return { ok: true };
    };
    const res = await resolveModelAccess(['A', 'B'], 'tok', { probe, warn: (m) => warnings.push(m) });
    assert.equal(res.model, 'A'); // A is treated as accessible, so no failover
    assert.deepEqual(res.checked, []);
    assert.deepEqual(warnings, []);
  });

  it('honours explicit model and the probe-model-access env toggle', async () => {
    const env = {
      INPUT_MODEL: process.env.INPUT_MODEL,
      'INPUT_PROBE-MODEL-ACCESS': process.env['INPUT_PROBE-MODEL-ACCESS'],
    };
    let preselectCalls = 0;
    let probeCalls = 0;
    try {
      process.env.INPUT_MODEL = 'prov/explicit';
      assert.equal(await resolvedModel({ preselect: () => { preselectCalls += 1; return { model: 'A', chain: ['A'] }; } }), 'prov/explicit');
      assert.equal(preselectCalls, 0);

      delete process.env.INPUT_MODEL;
      process.env['INPUT_PROBE-MODEL-ACCESS'] = 'false';
      assert.equal(await resolvedModel({
        preselect: () => { preselectCalls += 1; return { model: 'A', chain: ['A'] }; },
        probe: async () => { probeCalls += 1; return { ok: false, status: 403 }; },
      }), 'A');
      assert.equal(preselectCalls, 1);
      assert.equal(probeCalls, 0);
    } finally {
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
