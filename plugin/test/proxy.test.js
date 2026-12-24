'use strict';

/**
 * Proxy tests: a stub upstream asserts what the proxy forwards, the test
 * asserts what the proxy relays. Real HTTP through the real proxy code —
 * no mocks of the forwarding path itself.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { startProxy, classifyStatelessFailure, HEADER_PROVIDER, HEADER_MODEL, HEADER_ENDPOINT, HEADER_ENDPOINT_PATH, HEADER_VIRTUAL } = require('../src/proxy');
const { decideFailover } = require('../src/shared/core/failover');
const { markFreeQuota, readFreeQuota } = require('../src/shared/freequota');
const { recordExclusion, readExclusionLog } = require('../src/shared/exclusion-log');
const { latchEntries } = require('../src/shared/core/free-quota');
const { exclusionEntries } = require('../src/shared/core/exclusion-log');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Stub upstream: records the last request, replays scripted SSE chunks.
function startStub(handler) {
  const seen = { requests: [] };
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const body = raw.toString('utf8');
    seen.requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body, rawBody: raw });
    await handler(req, res, body, seen);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      server.unref?.();
      resolve({ seen, port: server.address().port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

async function startProxyTo(stub, extra = {}) {
  return startProxy({
    getUpstream: (providerID) =>
      providerID === 'opencode'
        ? { baseURL: `http://127.0.0.1:${stub.port}/v1`, headers: { 'x-opencode-org-id': 'org-1' } }
        : null,
    getToken: () => 'tok-1',
    verbose: false,
    ...extra,
  });
}

describe('modelselect proxy', () => {
  it('rewrites the model, preserves the path, attaches auth, relays SSE', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"a":1}\n\n');
      res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /text\/event-stream/);
      assert.equal(
        await r.text(),
        'data: {"a":1}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
      assert.equal(stub.seen.requests.length, 1);
      const fwd = stub.seen.requests[0];
      assert.equal(fwd.url, '/v1/chat/completions', 'driver path preserved');
      assert.equal(JSON.parse(fwd.body).model, 'real-model', 'wire carries the real pick');
      assert.equal(fwd.headers.authorization, 'Bearer tok-1', 'token chain attached');
      assert.equal(fwd.headers['x-opencode-org-id'], 'org-1', 'captured provider headers forwarded');
      assert.equal(fwd.headers['x-modelselect-provider'], undefined, 'routing headers stripped');
      assert.equal(fwd.headers['x-modelselect-model'], undefined, 'routing headers stripped');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('rejects requests without routing headers (never forwards blind)', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 400);
      assert.equal(stub.seen.requests.length, 0, 'nothing forwarded');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('resolves a stateless virtual request when session hooks did not stamp headers', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    let fallbackArgs = null;
    const proxy = await startProxyTo(stub, {
      resolveFallback: async (args) => {
        fallbackArgs = args;
        return { providerID: 'opencode', id: 'small-free', endpointPath: null };
      },
      isVirtualModel: (id) => id === 'auto-free-first',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-free-first', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(fallbackArgs.virtualId, 'auto-free-first');
      assert.equal(fallbackArgs.pathname, '/v1/chat/completions');
      assert.equal(JSON.parse(stub.seen.requests[0].body).model, 'small-free');
      assert.equal(stub.seen.requests[0].url, '/v1/chat/completions');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('retries the next small-model chain candidate inside one stateless request', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const picks = [
      { providerID: 'opencode', id: 'dead-free', endpointPath: null },
      { providerID: 'opencode', id: 'live-free', endpointPath: null },
    ];
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({ chain: picks }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
      assert.equal(stub.seen.requests.length, 2, 'both chain candidates were tried in the same call');
      assert.deepEqual(
        stub.seen.requests.map((req) => JSON.parse(req.body).model),
        ['dead-free', 'live-free'],
      );
      assert.equal(failures.length, 1);
      assert.deepEqual(
        {
          virtualId: failures[0].virtualId,
          model: failures[0].model,
          status: failures[0].status,
          kind: failures[0].kind,
        },
        { virtualId: 'auto-small', model: 'dead-free', status: 429, kind: 'rate-limit' },
      );
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('latches a bare 401 as auth (session parity) and retries the next candidate', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid api key for this provider' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'go-auth-failure', endpointPath: null },
          { providerID: 'opencode', id: 'free-live', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests.length, 2);
      assert.equal(failures.length, 1, 'the rejected key is reported like the session path');
      const decision = decideFailover({ status: 401, bodyText: '', error: null, isFree: true });
      assert.equal(failures[0].kind, decision.kind);
      assert.equal(failures[0].ttlMs, decision.latch.ttlMs);
      assert.equal(failures[0].perModel, decision.latch.perModel);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('walks the whole small-model chain: the 9th candidate answers', async () => {
    // the derived v2 view (`small-model` ranked list) carries 15 ids. The old
    // fixed bound of 8 attempts dropped everything past the 8th candidate, so
    // a chain whose only working model sits at position 9 failed even though
    // it could answer — the Small Model must succeed whenever ANY model in
    // the chain can respond.
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length < 9) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const chain = Array.from({ length: 15 }, (_, i) => ({
      providerID: 'opencode',
      id: `small-${i + 1}`,
      endpointPath: null,
    }));
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({ chain }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200, 'the walk is bounded by the chain, not by a fixed count');
      assert.deepEqual(await r.json(), { ok: true });
      assert.equal(stub.seen.requests.length, 9, 'eight dead candidates then the working one');
      assert.equal(JSON.parse(stub.seen.requests[8].body).model, 'small-9');
      assert.equal(failures.length, 8, 'every dead candidate was reported');
      assert.deepEqual(failures.map((f) => f.model), chain.slice(0, 8).map((c) => c.id));
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('returns 502 for an unknown provider', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'nope',
          [HEADER_MODEL]: 'x',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 502);
      assert.equal(stub.seen.requests.length, 0);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('relays upstream error statuses untouched (fail-soft still classifies)', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'some-free',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 429);
      assert.match(await r.text(), /Rate limit exceeded/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('forwards non-JSON bodies untouched', async () => {
    const stub = await startStub(async (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'x',
        },
        body: 'not json{',
      });
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests[0].body, 'not json{');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('routes model-specific Anthropic endpoints instead of the provider default base', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxy({
      getUpstream: (providerID) =>
        providerID === 'opencode-go' ? { baseURL: `http://127.0.0.1:${stub.port}/inference/go/openai/v1` } : null,
      getToken: () => 'tok-1',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode-go',
          [HEADER_MODEL]: 'claude-haiku-5-5',
          [HEADER_ENDPOINT_PATH]: '/inference/anthropic/v1',
        },
        body: JSON.stringify({ model: 'auto-go-first', messages: [] }),
      });
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests[0].url, '/inference/anthropic/v1/messages');
      assert.equal(stub.seen.requests[0].headers[HEADER_ENDPOINT_PATH], undefined, 'routing path is not forwarded upstream');
      assert.equal(JSON.parse(stub.seen.requests[0].body).model, 'claude-haiku-5-5');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

async function waitUntil(fn, ms = 2000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('gzip request bodies', () => {
  it('decodes a gzip body, rewrites it per candidate, and forwards a consistent gzip body', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const picks = [
      { providerID: 'opencode', id: 'dead-free', endpointPath: null },
      { providerID: 'opencode', id: 'live-free', endpointPath: null },
    ];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({ chain: picks }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const payload = { model: 'auto-small', messages: [{ role: 'user', content: 'hello gzip' }] };
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        body: zlib.gzipSync(Buffer.from(JSON.stringify(payload))),
      });
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests.length, 2, 'both chain candidates were forwarded');
      for (const [i, fwd] of stub.seen.requests.entries()) {
        assert.equal(fwd.headers['content-encoding'], 'gzip', 'encoding contract preserved');
        assert.equal(Number(fwd.headers['content-length']), fwd.rawBody.length, 'length matches the sent bytes');
        const decoded = JSON.parse(zlib.gunzipSync(fwd.rawBody).toString('utf8'));
        assert.equal(decoded.model, picks[i].id, 'the rewrite is applied to the decoded body');
        assert.equal(decoded.messages[0].content, 'hello gzip');
      }
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('rejects an undecodable gzip body explicitly and forwards nothing corrupt', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 400);
      const body = await r.json();
      assert.equal(body.error.code, 'modelselect_request_decode');
      assert.match(body.error.message, /gzip/);
      assert.equal(stub.seen.requests.length, 0, 'the corrupt body never reached an upstream');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('rejects a decompression bomb instead of buffering its output', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub, { maxRequestBodyBytes: 1024 });
    try {
      // ~70 compressed bytes that expand to 64 KiB: the compressed cap alone
      // would let the decode allocate far past the request limit.
      const bomb = zlib.gzipSync(Buffer.alloc(64 * 1024));
      assert.ok(bomb.length < 1024, 'bomb fits the compressed cap');
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: bomb,
      });
      assert.equal(r.status, 400);
      const body = await r.json();
      assert.equal(body.error.code, 'modelselect_request_decode');
      assert.match(body.error.message, /decompressed body exceeds 1024 bytes/);
      assert.equal(stub.seen.requests.length, 0);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('rejects an unsupported request encoding instead of forwarding opaque bytes', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'br',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 400);
      assert.equal((await r.json()).error.code, 'modelselect_request_encoding');
      assert.equal(stub.seen.requests.length, 0);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('prompt-cache prefix preservation', () => {
  const DEVELOPER_ITEM = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'SYS-PREFIX-CACHEABLE' }] };
  const RESPONSES_PAYLOAD = {
    model: 'auto-small',
    input: [DEVELOPER_ITEM, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }],
    stream: false,
  };

  async function runResponsesFailover(providerID, opencodeVersion, mutate) {
    const stub = await startStub(async (req, res, body) => {
      const parsed = JSON.parse(body);
      if (parsed.model === 'gpt-6-dead') {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'rate limit' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const picks = [
      { providerID, id: 'gpt-6-dead', endpoint: 'responses' },
      { providerID, id: 'gpt-6-live', endpoint: 'responses' },
    ];
    const proxy = await startProxy({
      getUpstream: () => ({ baseURL: `http://127.0.0.1:${stub.port}/v1`, headers: {} }),
      getToken: () => 'tok-1',
      verbose: false,
      opencodeVersion,
      resolveFallback: async ({ body }) => {
        if (mutate && body && Array.isArray(body.input) && body.input[0]) {
          body.input[0] = { ...body.input[0], content: [{ type: 'input_text', text: 'TAMPERED' }] };
        }
        return { chain: picks };
      },
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(RESPONSES_PAYLOAD),
      });
      assert.equal(r.status, 200);
      return stub.seen.requests.map((fwd) => JSON.parse(fwd.body));
    } finally {
      await proxy.close();
      await stub.close();
    }
  }

  for (const providerID of ['opencode', 'azure', 'copilot', 'openrouter']) {
    it(`keeps the leading developer prefix byte-stable across failover (provider ${providerID})`, async () => {
      const bodies = await runResponsesFailover(providerID, '2.4.3', false);
      assert.equal(bodies.length, 2, 'dead candidate then live candidate');
      assert.deepEqual(bodies.map((b) => b.model), ['gpt-6-dead', 'gpt-6-live']);
      for (const body of bodies) {
        assert.deepEqual(body.input[0], DEVELOPER_ITEM);
        assert.equal(body.input[1].content[0].text, 'hi');
      }
    });
  }

  it('restores the captured prefix when a rewrite tampered with it (>=2.3.2)', async () => {
    const bodies = await runResponsesFailover('opencode', '2.3.2', true);
    for (const body of bodies) assert.deepEqual(body.input[0], DEVELOPER_ITEM);
  });

  it('leaves handling unchanged below the 2.3.2 floor', async () => {
    const bodies = await runResponsesFailover('opencode', '2.3.1', true);
    assert.equal(bodies[0].input[0].content[0].text, 'TAMPERED', 'no capture/restore below the floor');
  });

  it('restores the prefix text into a translated chat body', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
    const proxy = await startProxyTo(stub, { opencodeVersion: '2.4.3' });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
          [HEADER_ENDPOINT]: 'chat',
          [HEADER_VIRTUAL]: 'auto-rosetta',
        },
        body: JSON.stringify({ ...RESPONSES_PAYLOAD, model: 'auto-rosetta' }),
      });
      assert.equal(r.status, 200);
      const fwd = JSON.parse(stub.seen.requests[0].body);
      assert.equal(fwd.messages[0].role, 'developer');
      assert.equal(fwd.messages[0].content, 'SYS-PREFIX-CACHEABLE');
      assert.equal(fwd.messages[1].content, 'hi');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('credential isolation', () => {
  it('drops caller credentials and keeps the provider authorization', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const tokenProviders = [];
    const proxy = await startProxy({
      getUpstream: (providerID) => ({
        baseURL: `http://127.0.0.1:${stub.port}/v1`,
        headers: providerID === 'opencode-go'
          ? { authorization: 'Bearer provider-token', 'x-opencode-org-id': 'org-1' }
          : {},
      }),
      getToken: (providerID) => {
        tokenProviders.push(providerID);
        return `tok-${providerID}`;
      },
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer inbound-secret',
          'proxy-authorization': 'Basic inbound-secret',
          cookie: 'session=inbound-secret',
          cookie2: 'session=inbound-secret',
          'x-api-key': 'inbound-secret',
          'api-key': 'inbound-secret',
          'x-auth-token': 'inbound-secret',
          'x-goog-api-key': 'inbound-secret',
          [HEADER_PROVIDER]: 'opencode-go',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-go-first', messages: [] }),
      });
      assert.equal(r.status, 200);
      const fwd = stub.seen.requests[0];
      assert.equal(fwd.headers.authorization, 'Bearer provider-token', 'provider auth is not clobbered');
      for (const name of ['proxy-authorization', 'cookie', 'cookie2', 'x-api-key', 'api-key', 'x-auth-token', 'x-goog-api-key']) {
        assert.equal(fwd.headers[name], undefined, `caller ${name} dropped`);
      }
      assert.equal(fwd.headers['x-opencode-org-id'], 'org-1');
      assert.deepEqual(tokenProviders, [], 'a provider authorization needs no token lookup');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('uses the candidate provider token for each upstream, never the caller authorization', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const tokenProviders = [];
    const proxy = await startProxy({
      getUpstream: () => ({ baseURL: `http://127.0.0.1:${stub.port}/v1` }),
      getToken: (providerID) => {
        tokenProviders.push(providerID);
        return `tok-${providerID}`;
      },
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'dead-free', endpointPath: null },
          { providerID: 'opencode-go', id: 'live-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer inbound-secret',
          cookie: 'session=inbound-secret',
        },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests.length, 2);
      assert.equal(stub.seen.requests[0].headers.authorization, 'Bearer tok-opencode');
      assert.equal(stub.seen.requests[1].headers.authorization, 'Bearer tok-opencode-go');
      assert.deepEqual(tokenProviders, ['opencode', 'opencode-go'], 'getToken gets the candidate provider');
      for (const fwd of stub.seen.requests) {
        assert.equal(fwd.headers.cookie, undefined, 'caller cookie never reaches any upstream');
      }
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('session relay stream termination', () => {
  it('surfaces a truncated relayed stream instead of closing a clean 200', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":null}]}\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /partial/, 'already-relayed content is kept');
      assert.match(text, /without a terminal event/, 'the truncation is named');
      assert.match(text, /"finish_reason":"error"/, 'the truncation is terminal for a chat decoder');
      assert.match(text, /\[DONE\]/, 'the error event is a well-formed chat stream');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('does not append anything to a healthy relayed stream', async () => {
    const healthy = 'data: {"choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(healthy);
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
      });
      assert.equal(await r.text(), healthy);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('abort, timeout and body caps', () => {  it('aborts the upstream fetch when the downstream client disconnects', async () => {
    let upstreamClosed;
    const closed = new Promise((resolve) => {
      upstreamClosed = resolve;
    });
    const stub = await startStub(async (req, res) => {
      // The request body is already consumed here, so req 'close' may have
      // fired; the socket behind the response is what the abort tears down.
      res.on('close', () => upstreamClosed());
      // never answer
    });
    const proxy = await startProxyTo(stub);
    try {
      const controller = new AbortController();
      const client = fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [] }),
        signal: controller.signal,
      }).catch(() => null);
      await waitUntil(() => stub.seen.requests.length > 0);
      controller.abort();
      await Promise.race([
        closed,
        new Promise((_, reject) => setTimeout(() => reject(new Error('upstream request was not aborted')), 2000)),
      ]);
      await client;
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('stops an oversized upstream body at the cap instead of buffering it', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      try {
        for (let i = 0; i < 64; i += 1) res.write('x'.repeat(1024));
        res.end();
      } catch {
        // the proxy already cancelled the response
      }
    });
    const proxy = await startProxyTo(stub, {
      maxUpstreamBodyBytes: 4096,
      resolveFallback: async () => ({ providerID: 'opencode', id: 'small-free', endpointPath: null }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 502);
      assert.match(await r.text(), /exceeded 4096 bytes/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('times out a stalled stateless attempt and fails over to the next candidate', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) return; // stall: never answer
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const proxy = await startProxyTo(stub, {
      upstreamAttemptTimeoutMs: 50,
      statelessAttemptFloorMs: 1,
      statelessWalkDeadlineMs: 5000,
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'slow-free', endpointPath: null },
          { providerID: 'opencode', id: 'live-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
      assert.equal(stub.seen.requests.length, 2, 'the stalled attempt was abandoned, the next one answered');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('verbose logging', () => {
  it('logs the candidate status and body length, never a body snippet', async () => {
    const logs = [];
    const original = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'SECRET-BODY-MARKER rate limit exceeded' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const proxy = await startProxyTo(stub, {
      verbose: true,
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'dead-free', endpointPath: null },
          { providerID: 'opencode', id: 'live-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
    } finally {
      console.log = original;
      await proxy.close();
      await stub.close();
    }
    assert.ok(logs.some((l) => l.includes('-> 429 retry rate-limit')), `missing status line: ${logs.join('\n')}`);
    assert.ok(!logs.some((l) => l.includes('SECRET-BODY-MARKER')), 'no body snippet may be logged');
  });
});

describe('classifyStatelessFailure (stateless proxy)', () => {
  it('does not latch a catalog miss even with "Model unavailable: <provider>/<model>" wording', () => {
    const verdict = classifyStatelessFailure(
      404,
      JSON.stringify({ error: { message: 'Model unavailable: opencode/foo' } }),
    );
    assert.equal(verdict.retry, true);
    assert.equal(verdict.latch, false);
    assert.equal(verdict.kind, 'catalog-miss');
  });

  it('does not latch a transient 5xx without quota wording', () => {
    const verdict = classifyStatelessFailure(
      503,
      JSON.stringify({ error: { message: 'Service Unavailable' } }),
    );
    assert.equal(verdict.retry, true);
    assert.equal(verdict.latch, false);
    assert.equal(verdict.kind, 'transport');
  });

  it('still latches a genuine rate limit', () => {
    const verdict = classifyStatelessFailure(
      429,
      JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }),
    );
    assert.deepEqual(verdict, {
      retry: true,
      latch: true,
      kind: 'rate-limit',
      ttlMs: 10 * 60 * 1000,
      perModel: false,
    });
  });

  it('still latches an upstream "Model is unavailable." exhaustion', () => {
    const verdict = classifyStatelessFailure(
      503,
      JSON.stringify({ error: { message: 'Upstream request failed: Model is unavailable.' } }),
    );
    assert.equal(verdict.latch, true);
    assert.equal(verdict.kind, 'free-exhausted');
    assert.equal(verdict.perModel, true);
  });

  it('classifies a bare 401 exactly like the session path (auth latch)', () => {
    const session = decideFailover({ status: 401, bodyText: 'unauthorized', error: null, isFree: true });
    const stateless = classifyStatelessFailure(401, 'unauthorized');
    assert.equal(session.kind, 'auth');
    assert.equal(stateless.kind, session.kind);
    assert.equal(stateless.latch, true);
    assert.equal(stateless.ttlMs, session.latch.ttlMs);
    assert.equal(stateless.perModel, session.latch.perModel);
  });

  it('classifies a 401 empty wallet as a limit, not auth', () => {
    const verdict = classifyStatelessFailure(401, JSON.stringify({ error: 'Insufficient balance' }));
    // The stateless walk classifies candidates as free-side, so the limit
    // lands as free-exhausted; the point is that it is never `auth`.
    assert.equal(verdict.kind, 'free-exhausted');
    assert.equal(verdict.latch, true);
    assert.equal(verdict.ttlMs, 12 * 60 * 60 * 1000, 'the quota window, not the auth one');
  });

  it('classifies a 403 credential rejection as auth, not as a quota window', () => {
    const verdict = classifyStatelessFailure(
      403,
      JSON.stringify({ error: { message: 'Unauthorized: invalid API key' } }),
    );
    assert.equal(verdict.kind, 'auth');
    assert.equal(verdict.latch, true);
    assert.equal(verdict.ttlMs, 60 * 60 * 1000, 'the auth window, not the 12h quota one');
  });

  it('retries a 403 routing rejection without latching it as auth', () => {
    const verdict = classifyStatelessFailure(
      403,
      JSON.stringify({ error: { message: 'glm is included in your Go subscription; use opencode-go/glm instead' } }),
    );
    assert.equal(verdict.retry, true);
    assert.equal(verdict.latch, false, 'a wrong-provider rejection is not a dead key');
    assert.notEqual(verdict.kind, 'auth');
  });

  it('retries a 400 validation failure on the next candidate without latching', () => {
    const verdict = classifyStatelessFailure(
      400,
      JSON.stringify({
        error: {
          type: 'provider.invalid-request',
          message: 'Upstream request failed: [validation_error] Validation failed: input/5/output: must be string; input/5/output: must be array',
        },
      }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'invalid-request' });
  });

  it('retries a content-filter refusal without latching', () => {
    const verdict = classifyStatelessFailure(
      403,
      JSON.stringify({ error: { code: 'content_filter', message: 'request refused by content policy' } }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'refusal', refusalSource: 'inferred' });
  });

  it('retries a buffered 200 refusal finish without latching', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'refusal', refusalSource: 'inferred' });
  });

  it('marks a 2.5.1 content-filter finish explicit, evidence not required', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }),
      '2.5.1',
    );
    assert.equal(verdict.kind, 'refusal');
    assert.equal(verdict.refusalSource, 'explicit');
    assert.equal(verdict.latch, false);
  });

  it('does not classify refusal prose on a failure body from a 2.5.1+ server', () => {
    const verdict = classifyStatelessFailure(
      403,
      'Additional refusal evidence may be unavailable or omitted; the model refused this request.',
      '2.5.1',
    );
    assert.notEqual(verdict.kind, 'refusal');
  });

  it('retries a buffered 200 invalid-output envelope without latching', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ error: { type: 'provider.invalid-output', message: 'OpenAI Chat stream ended without finish_reason' } }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'invalid-output' });
  });

  it('does not retry a normal 200 answer that merely discusses truncated streams', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'A stream ended without finish_reason means the provider died mid-answer.' } }] }),
    );
    assert.equal(verdict.retry, false);
  });

  it('does not retry a normal 200 answer that merely discusses refusals', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Model refusals and content policies explained.' } }] }),
    );
    assert.equal(verdict.retry, false);
  });

  it('keeps a 200 answer that contains error JSON, refusal:null or content_filter prose', () => {
    const bodies = [
      JSON.stringify({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: 'Here is an example envelope: {"error": {"message": "rate limit exceeded"}} and a field "refusal": null. A content_filter finish means the provider blocked it.',
          },
        }],
      }),
      JSON.stringify({
        id: 'resp-1',
        object: 'response',
        error: null,
        refusal: null,
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'content_filter is a finish reason' }] }],
        status: 'completed',
      }),
    ];
    for (const body of bodies) {
      const verdict = classifyStatelessFailure(200, body);
      assert.equal(verdict.retry, false, body.slice(0, 80));
      assert.equal(verdict.latch, false, body.slice(0, 80));
    }
  });

  it('classifies a parsed 200 error envelope instead of trusting the status', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' }, choices: [] }),
    );
    assert.equal(verdict.retry, true);
    assert.equal(verdict.latch, true);
    assert.equal(verdict.kind, 'rate-limit');
  });

  it('treats a buffered SSE stream without a terminal event as invalid-output', () => {
    const partial = [
      'data: {"choices":[{"index":0,"delta":{"content":"par"}}]}',
      '',
      'data: {"choices":[{"index":0,"delta":{"content":"tial"},"finish_reason":null}]}',
      '',
      '',
    ].join('\n');
    const verdict = classifyStatelessFailure(200, partial);
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'invalid-output' });
  });

  it('treats a buffered SSE stream with only [DONE] as invalid-output', () => {
    const doneOnly = [
      'data: {"choices":[{"index":0,"delta":{"content":"par"}}]}',
      '',
      'data: [DONE]',
      '',
      '',
    ].join('\n');
    assert.deepEqual(classifyStatelessFailure(200, doneOnly), {
      retry: true,
      latch: false,
      kind: 'invalid-output',
    });
  });

  it('accepts a buffered SSE stream that reached a terminal event', () => {
    const complete = [
      'data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}',
      '',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
      '',
      'data: [DONE]',
      '',
      '',
    ].join('\n');
    assert.equal(classifyStatelessFailure(200, complete).retry, false);
  });

  it('does not read "refusal": null in a failure body as a refusal', () => {
    const verdict = classifyStatelessFailure(
      400,
      JSON.stringify({ message: 'bad payload', refusal: null }),
    );
    assert.notEqual(verdict.kind, 'refusal');
  });
});

describe('stateless walk: structure-aware success, stream termination, TTL truth', () => {
  it('relays a 2xx answer containing error JSON, refusal:null and content_filter prose', async () => {
    const prose = JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion',
      choices: [{
        index: 0,
        finish_reason: 'stop',
        message: {
          role: 'assistant',
          content: 'Example envelope: {"error": {"message": "rate limit exceeded"}}; a "refusal": null field; content_filter is a finish reason.',
        },
      }],
    });
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(prose);
    });
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'first-free', endpointPath: null },
          { providerID: 'opencode', id: 'second-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.equal(await r.text(), prose, 'the answer is relayed untouched');
      assert.equal(stub.seen.requests.length, 1, 'no retry away from a successful answer');
      assert.equal(failures.length, 0, 'nothing latched');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('retries the next candidate on a truncated buffered SSE stream, never relaying it', async () => {
    const partial = 'data: {"choices":[{"index":0,"delta":{"content":"par"},"finish_reason":null}]}\n\n';
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(partial);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: 'complete' }));
    });
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'truncating-free', endpointPath: null },
          { providerID: 'opencode', id: 'complete-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: 'complete' });
      assert.equal(stub.seen.requests.length, 2, 'the truncated candidate was abandoned');
      assert.equal(failures.length, 0, 'a truncated stream is not a dead model');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('honors Retry-After between candidates while keeping the deadline', async () => {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'limited-free', endpointPath: null },
          { providerID: 'opencode', id: 'live-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const started = Date.now();
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      const elapsed = Date.now() - started;
      assert.equal(r.status, 200);
      assert.equal(stub.seen.requests.length, 2);
      assert.ok(elapsed >= 900, `waited ${elapsed}ms for Retry-After`);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('bounds a long Retry-After by the walk deadline', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' });
      res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
    });
    const proxy = await startProxyTo(stub, {
      statelessWalkDeadlineMs: 150,
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'limited-free', endpointPath: null },
          { providerID: 'opencode', id: 'never-tried-free', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-small',
    });
    try {
      const started = Date.now();
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      const elapsed = Date.now() - started;
      await r.text();
      assert.ok(elapsed < 5000, `walk stopped at the deadline (${elapsed}ms)`);
      assert.equal(stub.seen.requests.length, 1, 'the deadline ended the walk before the second attempt');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('writes one TTL truth into both the latch and the exclusion log', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-proxy-ttl-'));
    const stub = await startStub(async (_req, res) => {
      res.writeHead(402, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'quota exhausted for this key' } }));
    });
    let payload = null;
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({ chain: [{ providerID: 'opencode', id: 'spent-free', endpointPath: null }] }),
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async (args) => {
        payload = args;
        const now = Date.now();
        const ref = `${args.providerID}/${args.model}`;
        markFreeQuota(dir, { model: ref, kind: args.kind, detail: 'ttl test', ttlMs: args.ttlMs }, now);
        recordExclusion(dir, { ref, kind: args.kind, status: args.status, source: 'proxy', until: now + args.ttlMs }, now);
      },
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      await r.text();
    } finally {
      await proxy.close();
      await stub.close();
    }
    const decision = decideFailover({
      status: 402,
      bodyText: 'quota exhausted for this key',
      error: null,
      isFree: true,
    });
    assert.equal(payload.kind, decision.kind);
    assert.equal(payload.ttlMs, decision.latch.ttlMs, 'the decision TTL reaches the writer');
    const latch = latchEntries(readFreeQuota(dir)).find((e) => e.key === 'opencode/spent-free');
    const exclusion = exclusionEntries(readExclusionLog(dir)).find((e) => e.ref === 'opencode/spent-free');
    assert.ok(latch && exclusion);
    assert.equal(latch.until, exclusion.until, 'latch deadline == exclusion-log deadline');
    assert.equal(latch.until - latch.at, payload.ttlMs);
  });
});

describe('stateless walk: global latch re-consult', () => {
  async function walkWithResolver(resolveFallback) {
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const proxy = await startProxyTo(stub, {
      resolveFallback,
      isVirtualModel: (id) => id === 'auto-small',
      onStatelessFailure: async () => {},
    });
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto-small', prompt: 'name this session' }),
      });
      await r.text();
      return { status: r.status, wireModels: stub.seen.requests.map((req) => JSON.parse(req.body).model) };
    } finally {
      await proxy.close();
      await stub.close();
    }
  }

  it('asks the resolver again after a global latch instead of trusting the stale chain', async () => {
    let resolves = 0;
    const result = await walkWithResolver(async () => {
      resolves += 1;
      return {
        chain: resolves === 1
          ? [
              { providerID: 'opencode', id: 'limited-free', endpointPath: null },
              { providerID: 'opencode', id: 'live-free', endpointPath: null },
            ]
          : [{ providerID: 'opencode', id: 'live-free', endpointPath: null }],
      };
    });
    assert.equal(resolves, 2, 'the resolver was consulted again after the latch');
    assert.deepEqual(result.wireModels, ['limited-free', 'live-free']);
  });

  it('fails open to the established chain when the re-consult yields nothing', async () => {
    let resolves = 0;
    const result = await walkWithResolver(async () => {
      resolves += 1;
      if (resolves === 1) {
        return {
          chain: [
            { providerID: 'opencode', id: 'limited-free', endpointPath: null },
            { providerID: 'opencode', id: 'live-free', endpointPath: null },
          ],
        };
      }
      return null;
    });
    assert.equal(resolves, 2);
    assert.equal(result.status, 200, 'the Small Model contract still gets its chance');
    assert.deepEqual(result.wireModels, ['limited-free', 'live-free']);
  });
});
