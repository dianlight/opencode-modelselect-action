'use strict';

/**
 * Proxy-level auto-rosetta tests. Real HTTP through the real proxy and a stub
 * upstream: request translation, terminal errors, stream termination, and the
 * no-body/no-token logging contract.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  startProxy,
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  HEADER_ENDPOINT_PATH,
  HEADER_PROTOCOL,
  HEADER_VIRTUAL,
  upstreamErrorCode,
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
        ? { baseURL: `http://127.0.0.1:${stub.port}/v1`, headers: { 'x-opencode-org-id': 'org-1' } }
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

describe('auto-rosetta proxy translation', () => {
  it('translates the wire request to chat completions and the response back to Responses', async () => {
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
      assert.equal(body.object, 'response');
      assert.equal(body.output_text, 'hi there');
      assert.equal(body.model, 'real-model');
      const fwd = stub.seen.requests[0];
      assert.equal(fwd.url, '/v1/chat/completions');
      assert.equal(JSON.parse(fwd.body).model, 'real-model');
      assert.equal(JSON.parse(fwd.body).messages[0].content, 'hello world');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('auto-rosetta block429: a concrete upstream 429 is not forwarded; managed inside proxy', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'rate limit hit', type: 'rate_limit' } }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      // Not provider.quota / 429 relayed; retryable modelselect error so
      // modelselect's retry hook drives chain failover.
      assert.equal(r.status, 503, 'upstream 429 blocked; not forwarded to host');
      const body = JSON.parse(await r.text());
      assert.equal(body.error.type, 'modelselect_upstream_quota');
      assert.equal(body.error.code, 'modelselect_upstream_quota');
      assert.equal(body.error.modelselect_kind, 'rate-limit', 'verdict stamped for the session hooks');
      assert.equal(body.error.modelselect_per_model, false, 'a 429 is the shared account backoff');
      assert.notEqual(body.error.code, 'upstream_error');
      assert.equal(body.object, undefined, 'not a success-shaped response');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('turns a rosetta upstream error into a retryable modelselect error (no converter leak)', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      // Not relayed as the provider error: the proxy owns the failure so
      // modelselect's retry hook can move the rosetta session to the next
      // chain candidate before OpenCode sees a terminal error.
      assert.equal(r.status, 503);
      const body = JSON.parse(await r.text());
      assert.equal(body.error.type, 'modelselect_upstream_retry');
      assert.equal(body.error.code, 'modelselect_upstream_retry');
      assert.equal(body.error.modelselect_kind, 'transport');
      assert.equal(body.error.modelselect_ttl_ms, null, 'no latch, no TTL stamp');
      assert.notEqual(body.error.code, 'upstream_error');
      assert.match(body.error.message, /upstream error 503 on opencode\/real-model/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('preserves a terminal error for a non-rosetta stamped request even when it asked for a stream', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true }, { [HEADER_VIRTUAL]: 'auto-free-first' });
      assert.equal(r.status, 503);
      const body = JSON.parse(await r.text());
      assert.equal(body.error.message, 'upstream unavailable');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('does not feed a JSON upstream response to the SSE converter when a stream was requested', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'still here' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.output_text, 'still here', 'content is never dropped');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('terminates a translated SSE stream with Responses events (no [DONE] leak)', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'hi' }, finish_reason: null }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /event: response\.created/);
      assert.match(text, /event: response\.completed/);
      assert.doesNotMatch(text, /\[DONE\]/);
      assert.doesNotMatch(text, /chat\.completion\.chunk/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('keeps a chat-wire request on chat completions: the upstream finish_reason is not converted away', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'hi' }, finish_reason: null }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { ...ROSETTA_HEADERS },
        body: JSON.stringify({ model: 'auto-rosetta', messages: [{ role: 'user', content: 'hi' }], stream: true }),
      });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /"object":"chat\.completion\.chunk"/);
      assert.match(text, /"finish_reason":"stop"/, 'the host chat decoder needs its finish_reason');
      assert.doesNotMatch(text, /event: response\./);
      assert.doesNotMatch(text, /response\.completed/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('converts a messages upstream back to chat for a chat-wire request', async () => {
    const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(ev('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }));
      res.write(ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
      res.write(ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }));
      res.write(ev('content_block_stop', { type: 'content_block_stop', index: 0 }));
      res.write(ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }));
      res.write(ev('message_stop', { type: 'message_stop' }));
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: { ...ROSETTA_HEADERS, [HEADER_ENDPOINT]: 'messages' },
        body: JSON.stringify({ model: 'auto-rosetta', messages: [{ role: 'user', content: 'hi' }], stream: true }),
      });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /"object":"chat\.completion\.chunk"/);
      assert.match(text, /"finish_reason":"stop"/, 'message_stop is mapped to a chat finish chunk');
      assert.match(text, /hello/);
      assert.doesNotMatch(text, /event: response\./);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('fails explicitly on unrepresentable content instead of dropping it', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [{ providerID: 'opencode', id: 'chat-target', endpoint: 'chat', endpointPath: null }],
      }),
      isVirtualModel: (id) => id === 'auto-rosetta',
    });
    try {
      // No routing headers: the stateless walk owns failover, so an
      // unrepresentable request that exhausts the chain stays terminal.
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'auto-rosetta',
          input: [{ role: 'user', content: [{ type: 'input_text', text: 'keep me' }, { type: 'mystery_part', payload: 'x' }] }],
          stream: false,
        }),
      });
      assert.equal(r.status, 502);
      const body = JSON.parse(await r.text());
      assert.match(body.error.message, /cannot represent content part/);
      assert.equal(stub.seen.requests.length, 0, 'never forwards a silently truncated prompt');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('never logs the request body or the token, even in verbose mode', async () => {
    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => logs.push(args.map(String).join(' '));
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
    const proxy = await startProxyTo(stub, { verbose: true });
    try {
      const r = await post(proxy);
      assert.equal(r.status, 200);
      const joined = logs.join('\n');
      assert.doesNotMatch(joined, /tok-secret-123/);
      assert.doesNotMatch(joined, /hello world/);
      assert.doesNotMatch(joined, /"input"/);
      assert.ok(joined.includes('real-model'), 'still logs the routing decision');
    } finally {
      console.log = originalLog;
      await proxy.close();
      await stub.close();
    }
  });

  it('preserves a chat-shaped source prompt instead of translating it as Responses', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'kept' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { model: 'auto-rosetta', messages: [{ role: 'user', content: 'keep me' }], stream: false });
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.output_text, 'kept');
      const forwarded = JSON.parse(stub.seen.requests[0].body);
      assert.deepEqual(forwarded.messages, [{ role: 'user', content: 'keep me' }]);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('refuses an empty translated request with an explicit error (never reaches upstream)', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { model: 'auto-rosetta', stream: false });
      assert.equal(r.status, 502);
      const body = JSON.parse(await r.text());
      assert.match(body.error.message, /ROSETTA_EMPTY_REQUEST/);
      assert.equal(stub.seen.requests.length, 0, 'an empty request is never dispatched');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('reports a truncated translated stream as a Responses error event', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      // One delta, no finish_reason, no [DONE]: the upstream died mid-stream.
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }] }) + '\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /event: error/);
      assert.match(text, /without a terminal event/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('fails explicitly when the upstream body is not JSON (never relays it untranslated)', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('not json at all');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 502);
      const body = JSON.parse(await r.text());
      assert.match(body.error.message, /not valid JSON/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('retries a truncated buffered translated stream on the next stateless candidate', async () => {
    const truncated = 'data: ' + JSON.stringify({
      id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
      choices: [{ index: 0, delta: { role: 'assistant', content: 'par' }, finish_reason: null }],
    }) + '\n\n';
    const stub = await startStub(async (_req, res, _body, seen) => {
      if (seen.requests.length === 1) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(truncated);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-2', object: 'chat.completion', created: 1, model: 'm',
        choices: [{ index: 0, message: { role: 'assistant', content: 'complete' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
    const failures = [];
    const proxy = await startProxyTo(stub, {
      resolveFallback: async () => ({
        chain: [
          { providerID: 'opencode', id: 'truncating-model', endpoint: 'chat', endpointPath: null },
          { providerID: 'opencode', id: 'complete-model', endpoint: 'chat', endpointPath: null },
        ],
      }),
      isVirtualModel: (id) => id === 'auto-rosetta',
      onStatelessFailure: async (args) => failures.push(args),
    });
    try {
      // No routing headers: the stateless walk owns the failover.
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(RESPONSES_BODY),
      });
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.output_text, 'complete', 'the truncated candidate was not relayed');
      assert.equal(stub.seen.requests.length, 2);
      assert.equal(failures.length, 0, 'a truncated stream never latches');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('leaves legacy virtual anchors untranslated', async () => {    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-1', choices: [] }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await fetch(`http://127.0.0.1:${proxy.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [HEADER_PROVIDER]: 'opencode',
          [HEADER_MODEL]: 'real-model',
          [HEADER_ENDPOINT]: 'chat',
          [HEADER_VIRTUAL]: 'auto-free-first',
        },
        body: JSON.stringify({ model: 'auto-free-first', messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(r.status, 200);
      assert.equal(await r.text(), JSON.stringify({ id: 'chatcmpl-1', choices: [] }));
      const fwd = stub.seen.requests[0];
      assert.equal(fwd.url, '/v1/chat/completions');
      assert.equal(JSON.parse(fwd.body).model, 'real-model');
      assert.equal(JSON.parse(fwd.body).messages[0].content, 'hi');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('(P9a) google target with a hosted web_search tool is rejected before upstream', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, {
        model: 'auto-rosetta',
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'search the web' }] }],
        tools: [{ type: 'web_search_preview' }],
        stream: false,
      }, { [HEADER_ENDPOINT]: 'google' });
      // Stamped/session request: the target cannot represent the tool, so the
      // failure is per-candidate and comes back retryable for the session
      // hooks to walk on. Never dispatched.
      assert.equal(r.status, 503);
      const body = JSON.parse(await r.text());
      assert.equal(body.error.code, 'modelselect_translation_retry');
      assert.equal(body.error.modelselect_kind, 'invalid-request');
      assert.match(body.error.message, /ROSETTA_UNSUPPORTED_FEATURE/);
      assert.match(body.error.message, /web_search_preview/);
      assert.equal(stub.seen.requests.length, 0, 'a silently-degraded request is never dispatched');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('(P9b) a stamped translation failure is retryable, not terminal', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    const proxy = await startProxyTo(stub);
    try {
      // Same unrepresentable input as the stateless terminal case, but on a
      // stamped/session request: the session hooks own the chain walk, so the
      // proxy must hand them a retryable envelope instead of a terminal 502.
      const r = await post(proxy, {
        model: 'auto-rosetta',
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'keep me' }, { type: 'mystery_part', payload: 'x' }] }],
        stream: false,
      });
      assert.equal(r.status, 503);
      const body = JSON.parse(await r.text());
      assert.equal(body.error.type, 'modelselect_translation_retry');
      assert.equal(body.error.code, 'modelselect_translation_retry');
      assert.equal(body.error.modelselect_kind, 'invalid-request', 'stamped for the session hooks');
      assert.equal(body.error.modelselect_ttl_ms, undefined, 'never latches: not a model quota signal');
      assert.match(body.error.message, /ROSETTA_UNSUPPORTED_FEATURE/);
      assert.equal(stub.seen.requests.length, 0);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('(P9d) translates a CRLF-delimited upstream SSE stream incrementally', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'hi' }, finish_reason: null }] }) + '\r\n\r\n');
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\r\n\r\n');
      res.write('data: [DONE]\r\n\r\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /event: response\.created/);
      assert.match(text, /event: response\.completed/);
      assert.doesNotMatch(text, /event: error/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('(P9e) a malformed upstream SSE chunk surfaces as a Responses error event', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }] }) + '\n\n');
      res.write('data: {this is not json}\n\n');
      res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, { ...RESPONSES_BODY, stream: true });
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.match(text, /event: error/, 'the bad chunk must surface, not vanish into a silent 200');
      assert.match(text, /not valid JSON|stream translation failed|without a terminal event/);
      assert.doesNotMatch(text, /event: response\.completed/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});

describe('auto-rosetta session latch kind', () => {
  it('latches a 403 rejection as auth, with the auth TTL', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Model access is disabled', type: 'authentication' } }));
    });
    const failures = [];
    const proxy = await startProxyTo(stub, { onStatelessFailure: async (args) => failures.push(args) });
    try {
      const r = await post(proxy);
      assert.equal(r.status, 503);
      const body = await r.json();
      assert.equal(body.error.type, 'modelselect_upstream_retry');
      assert.equal(body.error.modelselect_kind, 'auth', 'stamp carries the verdict past the synthetic wording');
      assert.equal(body.error.modelselect_ttl_ms, 60 * 60 * 1000);
      assert.equal(body.error.modelselect_per_model, true);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].kind, 'auth');
      assert.equal(failures[0].ttlMs, 60 * 60 * 1000, 'auth window, not the 12h quota window');
      assert.equal(failures[0].perModel, true);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('does not latch a 403 content-filter refusal', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'content_filter', message: 'request refused by content policy' } }));
    });
    const failures = [];
    const proxy = await startProxyTo(stub, { onStatelessFailure: async (args) => failures.push(args) });
    try {
      const r = await post(proxy);
      assert.equal(r.status, 503);
      const body = await r.json();
      assert.equal(body.error.modelselect_kind, 'refusal', 'a refusal must not be relabelled quota downstream');
      assert.equal(body.error.modelselect_ttl_ms, null);
      assert.equal(failures.length, 0, 'a refusal is not a dead model');
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('stamps the real upstream 403 status and safe machine code without leaking prose', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        error: {
          code: 'free_model_restricted',
          message: 'Free models are not available to this account yet. Link a GitHub account. Bearer supersecret',
        },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 503);
      const body = await r.json();
      assert.equal(body.error.modelselect_kind, 'unknown');
      assert.equal(body.error.modelselect_upstream_status, 403);
      assert.equal(body.error.modelselect_upstream_code, 'free_model_restricted');
      assert.doesNotMatch(JSON.stringify(body), /supersecret|not available to this account/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('extracts only machine codes from upstream error bodies', () => {
    assert.equal(upstreamErrorCode('{"error":{"code":"err_free_access_denied","message":"secret prose"}}'), 'err_free_access_denied');
    assert.equal(upstreamErrorCode('{"error":"Insufficient balance"}'), null);
    assert.equal(upstreamErrorCode('{"error":{"code":400,"type":"authentication"}}'), 'authentication');
    assert.equal(upstreamErrorCode('not json'), null);
  });

  it('translates a custom-route partner when its declared protocol is chat', async () => {
    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'partner-chat', choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy, RESPONSES_BODY, {
        [HEADER_ENDPOINT]: 'custom',
        [HEADER_ENDPOINT_PATH]: '/inference/custom/conn_partner',
        [HEADER_PROTOCOL]: 'chat',
        [HEADER_MODEL]: 'partner-chat',
      });
      assert.equal(r.status, 200);
      const answer = await r.json();
      assert.equal(answer.object, 'response');
      assert.equal(stub.seen.requests.length, 1);
      assert.equal(stub.seen.requests[0].url, '/inference/custom/conn_partner/chat/completions');
      assert.match(stub.seen.requests[0].body, /"messages"/);
      assert.doesNotMatch(stub.seen.requests[0].body, /"input"/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });
});
