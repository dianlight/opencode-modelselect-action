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

const { startProxy, classifyStatelessFailure, HEADER_PROVIDER, HEADER_MODEL, HEADER_ENDPOINT_PATH } = require('../src/proxy');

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
      assert.equal(await r.text(), 'data: {"a":1}\n\ndata: [DONE]\n\n');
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

  it('retries a provider-scoped auth failure without latching the model', async () => {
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
      assert.equal(failures.length, 0, 'auth is not a model exhaustion');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('walks the whole small-model chain: the 9th candidate answers', async () => {
    // `data/model-config-v2.json::small-model.models` carries 15 ids. The old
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

describe('abort, timeout and body caps', () => {
  it('aborts the upstream fetch when the downstream client disconnects', async () => {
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
    assert.deepEqual(verdict, { retry: true, latch: false });
  });

  it('does not latch a transient 5xx without quota wording', () => {
    const verdict = classifyStatelessFailure(
      503,
      JSON.stringify({ error: { message: 'Service Unavailable' } }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false });
  });

  it('still latches a genuine rate limit', () => {
    const verdict = classifyStatelessFailure(
      429,
      JSON.stringify({ error: { message: 'Rate limit exceeded. Please try again later.' } }),
    );
    assert.deepEqual(verdict, { retry: true, latch: true, kind: 'rate-limit' });
  });

  it('still latches an upstream "Model is unavailable." exhaustion', () => {
    const verdict = classifyStatelessFailure(
      503,
      JSON.stringify({ error: { message: 'Upstream request failed: Model is unavailable.' } }),
    );
    assert.equal(verdict.latch, true);
    assert.equal(verdict.kind, 'exhaustion');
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
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'refusal' });
  });

  it('retries a buffered 200 refusal finish without latching', () => {
    const verdict = classifyStatelessFailure(
      200,
      JSON.stringify({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }),
    );
    assert.deepEqual(verdict, { retry: true, latch: false, kind: 'refusal' });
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
});
