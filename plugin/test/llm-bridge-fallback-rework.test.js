'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const rosetta = require('../src/shared/rosetta-translate');
const llmBridge = require('../src/shared/llm-bridge-translate');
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

describe('llm-bridge fallback rework', () => {
  const original = {};
  afterEach(() => {
    for (const [k, v] of Object.entries(original)) {
      if (k.startsWith('bridge.')) llmBridge[k.slice(7)] = v;
      else rosetta[k] = v;
    }
    for (const k of Object.keys(original)) delete original[k];
  });

  it('falls back for buffered JSON response when rosetta response translation fails', async () => {
    original.translateResponse = rosetta.translateResponse;
    rosetta.translateResponse = () => { const e = new Error('rosetta response boom'); e.code = 'ROSETTA_INTERNAL_ERROR'; throw e; };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'json fallback ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.object, 'response');
      assert.match(JSON.stringify(body), /json fallback ok/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('bridge-marker response translation works when rosetta converter cannot be created', async () => {
    original.translateRequest = rosetta.translateRequest;
    original.createConverter = rosetta.createConverter;
    rosetta.translateRequest = () => { const e = new Error('rosetta req boom'); e.code = 'ROSETTA_INTERNAL_ERROR'; throw e; };
    rosetta.createConverter = () => { throw new Error('no converter'); };

    const stub = await startStub(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-2', object: 'chat.completion', created: 1, model: 'real-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'bridge marker ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      }));
    });
    const proxy = await startProxyTo(stub);
    try {
      const r = await post(proxy);
      assert.equal(r.status, 200);
      const body = JSON.parse(await r.text());
      assert.equal(body.object, 'response');
      assert.match(JSON.stringify(body), /bridge marker ok/);
    } finally {
      await proxy.close();
      await stub.close();
    }
  });

  it('fails closed on incomplete bridged SSE output (no terminal event)', async () => {
    await assert.rejects(
      () => llmBridge.translateBufferedSSE(
        'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"},"finish_reason":null}]}\n\n',
        'chat',
        'responses',
      ),
      (err) => err && err.code === 'LLM_BRIDGE_INCOMPLETE_STREAM',
    );

    await assert.rejects(
      () => llmBridge.translateBufferedSSE(
        'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"},"finish_reason":null}]}\n\n',
        'chat',
        'chat',
      ),
      (err) => err && err.code === 'LLM_BRIDGE_INCOMPLETE_STREAM',
    );
  });

  it('rejects failed/incomplete Responses JSON (no synthetic completed success)', async () => {
    const failed = { id: 'r1', object: 'response', status: 'failed', model: 'm', output: [], error: { message: 'boom' } };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(failed), 'responses', 'chat'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
    const incomplete = { id: 'r2', object: 'response', status: 'incomplete', model: 'm', output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }] }], incomplete_details: { reason: 'max_output_tokens' } };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(incomplete), 'responses', 'chat'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
  });

  it('rejects errored/non-terminal chat and anthropic JSON (no synthetic success)', async () => {
    const chatErr = { error: { message: 'bad', type: 'invalid_request_error' } };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(chatErr), 'chat', 'responses'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
    const chatNoFinish = { id: 'c1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: null }] };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(chatNoFinish), 'chat', 'responses'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
    const anthErr = { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(anthErr), 'messages', 'responses'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
  });

  it('responses->chat JSON fails closed on refusal/unsupported required parts (no silent drop)', async () => {
    const refusalResp = {
      id: 'r3', object: 'response', status: 'completed', model: 'm',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'I cannot help with that' }] }],
    };
    const out = await llmBridge.translateBufferedJSONResponse(JSON.stringify(refusalResp), 'responses', 'chat');
    // refusal is preserved explicitly
    assert.equal(out.choices[0].message.refusal, 'I cannot help with that');

    const unsupportedPart = {
      id: 'r4', object: 'response', status: 'completed', model: 'm',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }, { type: 'output_image', image_url: 'http://x' }] }],
    };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(unsupportedPart), 'responses', 'chat'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );

    const unsupportedItem = {
      id: 'r5', object: 'response', status: 'completed', model: 'm',
      output: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'secret' }] }],
    };
    await assert.rejects(
      () => llmBridge.translateBufferedJSONResponse(JSON.stringify(unsupportedItem), 'responses', 'chat'),
      (err) => err && err.code === 'LLM_BRIDGE_UNSUPPORTED_RESPONSE',
    );
  });
});
