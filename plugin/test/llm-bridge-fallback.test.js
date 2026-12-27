'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const rosetta = require('../src/shared/rosetta-translate');
const {
  startProxy,
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  HEADER_VIRTUAL,
} = require('../src/proxy');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startStub(handler) {
  const seen = { requests: [] };
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    seen.requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body });
    await handler(req, res, body, seen);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      server.unref?.();
      resolve({ seen, port: server.address().port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function startProxyTo(stub, extra = {}) {
  return startProxy({
    getUpstream: (providerID) =>
      providerID === 'opencode'
        ? { baseURL: `http://127.0.0.1:${stub.port}/v1`, headers: {} }
        : null,
    getToken: () => 'tok-secret-123',
    verbose: false,
    ...extra,
  });
}

const ROSETTA_HEADERS = {
  'content-type': 'application/json',
  [HEADER_PROVIDER]: 'opencode',
  [HEADER_MODEL]: 'real-model',
  [HEADER_ENDPOINT]: 'chat',
  [HEADER_VIRTUAL]: 'auto-rosetta',
};

const RESPONSES_BODY = {
  model: 'auto-rosetta',
  input: [{ role: 'user', content: [{ type: 'input_text', text: 'hello world' }] }],
  stream: false,
};

async function post(proxy, body = RESPONSES_BODY, extraHeaders = {}) {
  return fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
    method: 'POST',
    headers: { ...ROSETTA_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  });
}

describe('llm-bridge fallback (auto-rosetta)', () => {
  const original = {};
  afterEach(() => {
    for (const [k, v] of Object.entries(original)) rosetta[k] = v;
    for (const k of Object.keys(original)) delete original[k];
  });

  it('falls back to llm-bridge when rosetta request translation fails (non-stream)', async () => {
    original.translateRequest = rosetta.translateRequest;
    rosetta.translateRequest = () => { const e = new Error('rosetta boom'); e.code = 'ROSETTA_INTERNAL_ERROR'; throw e; };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'hi there' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      // Response should be translated back to Responses shape.
      assert.equal(body.object, 'response');
      assert.match(JSON.stringify(body), /hi there/);
      // Upstream received a chat-completions request (translated by llm-bridge).
      const fwd = stub.seen.requests[0];
      assert.equal(fwd.url, '/v1/chat/completions');
      const sent = JSON.parse(fwd.body);
      assert.equal(sent.model, 'real-model');
      assert.ok(Array.isArray(sent.messages));
      assert.match(JSON.stringify(sent.messages), /hello world/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('falls back to llm-bridge when rosetta request translation fails (streaming SSE)', async () => {
    original.translateRequest = rosetta.translateRequest;
    rosetta.translateRequest = () => { throw new Error('rosetta stream req boom'); };

    const sse = [
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"real-model","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"},"finish_reason":null}]}',
      '',
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"real-model","choices":[{"index":0,"delta":{"content":" there"},"finish_reason":null}]}',
      '',
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"real-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse);
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const text = await r.text();
      // Should be Responses-shaped SSE events, not raw chat chunks.
      assert.match(text, /response\./);
      assert.match(text, /hi/);
      assert.match(text, /there/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('preserves original rosetta error when both rosetta and llm-bridge fail on request', async () => {
    original.translateRequest = rosetta.translateRequest;
    rosetta.translateRequest = () => { const e = new Error('rosetta original'); e.code = 'ROSETTA_INTERNAL_ERROR'; throw e; };

    const llmBridge = require('../src/shared/llm-bridge-translate');
    original._bridgeTranslateRequest = llmBridge.translateRequest;
    llmBridge.translateRequest = () => { throw new Error('bridge boom'); };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'x' }, finish_reason: 'stop' }] }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      // Non-safety rosetta failure: bridge tried and failed too -> original rosetta error preserved.
      assert.equal(r.status, 502);
      const body = JSON.parse(await r.text());
      assert.match(body.error.message, /rosetta original/);
      assert.doesNotMatch(body.error.message, /bridge boom/);
    } finally {
      llmBridge.translateRequest = original._bridgeTranslateRequest;
      delete original._bridgeTranslateRequest;
      await proxy.close();
      await stub.close();
    }
  });

  it('does not bypass rosetta safety rejection (ROSETTA_UNSUPPORTED_FEATURE)', async () => {
    original.translateRequest = rosetta.translateRequest;
    rosetta.translateRequest = () => { const e = new Error('unsupported'); e.code = 'ROSETTA_UNSUPPORTED_FEATURE'; throw e; };

    const llmBridge = require('../src/shared/llm-bridge-translate');
    original._bridgeTranslateRequest = llmBridge.translateRequest;
    let bridgeCalled = 0;
    llmBridge.translateRequest = () => { bridgeCalled++; throw new Error('bridge should not be called'); };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 503);
      const body = JSON.parse(await r.text());
      assert.equal(body.error.code, 'modelselect_translation_retry');
      assert.equal(bridgeCalled, 0);
      assert.equal(stub.seen.requests.length, 0);
    } finally {
      llmBridge.translateRequest = original._bridgeTranslateRequest;
      delete original._bridgeTranslateRequest;
      await proxy.close();
      await stub.close();
    }
  });

  it('does not change non-rosetta (passthrough) behavior', async () => {
    original.translateRequest = rosetta.translateRequest;
    let called = 0;
    rosetta.translateRequest = (...args) => { called++; return original.translateRequest(...args); };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, passthrough: true }));
    });
    const proxy = await startProxyTo(stub);
    try {
      // No HEADER_VIRTUAL=auto-rosetta, and endpoint is responses-like passthrough.
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
          [HEADER_ENDPOINT]: 'responses',
          // no auto-rosetta virtual header
        },
        body: JSON.stringify({ model: 'x', input: 'hi' }),
      });
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.passthrough, true);
      assert.equal(called, 0);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});
