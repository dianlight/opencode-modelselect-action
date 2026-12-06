'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeTargetProtocol,
  supportedTargetProtocols,
  canTranslateTarget,
  createConverter,
  translateRequest,
  translateResponse,
  targetUpstreamPath,
  geminiSdkToRest,
  serializeResponsesEvent,
  parseSSE,
  parseUpstreamSSEEvent,
} = require('../src/shared/rosetta-translate');

describe('rosetta-translate adapter', () => {
  it('normalizes target protocols', () => {
    assert.equal(normalizeTargetProtocol('responses'), 'responses');
    assert.equal(normalizeTargetProtocol('chat'), 'chat');
    assert.equal(normalizeTargetProtocol('openai-compatible'), 'chat');
    assert.equal(normalizeTargetProtocol('messages'), 'messages');
    assert.equal(normalizeTargetProtocol('anthropic'), 'messages');
    assert.equal(normalizeTargetProtocol('google'), 'google');
    assert.equal(normalizeTargetProtocol('gemini'), 'google');
    assert.equal(normalizeTargetProtocol(''), 'responses');
  });

  it('reports supported targets and converter availability', () => {
    assert.deepEqual(supportedTargetProtocols(), ['chat', 'messages', 'google', 'responses']);
    for (const p of ['chat', 'messages', 'google', 'responses']) assert.equal(canTranslateTarget(p), true);
    assert.equal(canTranslateTarget('bogus'), false);
  });

  it('selects converters for responses->chat/messages/google and passthrough for responses', () => {
    assert.equal(createConverter('responses'), null);
    assert.ok(createConverter('chat'));
    assert.ok(createConverter('messages'));
    assert.ok(createConverter('google'));
  });

  it('translates Responses request to chat completions', () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false };
    const out = translateRequest('chat', req);
    assert.equal(out.protocol, 'chat');
    assert.ok(out.converter);
    assert.ok(Array.isArray(out.request.messages));
    assert.equal(out.request.messages[0].role, 'user');
  });

  it('translates Responses request to Anthropic messages', () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false, max_output_tokens: 64 };
    const out = translateRequest('messages', req);
    assert.equal(out.protocol, 'messages');
    assert.ok(Array.isArray(out.request.messages));
    assert.equal(out.request.max_tokens, 64);
  });

  it('translates Responses request to Gemini REST shape', () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: false };
    const out = translateRequest('google', req);
    assert.equal(out.protocol, 'google');
    assert.ok(Array.isArray(out.request.contents));
    assert.equal(out.request.model, undefined, 'model must not be in REST body');
  });

  it('passes through responses target', () => {
    const req = { model: 'm', input: [] };
    const out = translateRequest('responses', req);
    assert.equal(out.protocol, 'responses');
    assert.equal(out.converter, null);
    assert.equal(out.request, req);
  });

  it('refuses to dispatch a request whose conversation is empty', () => {
    // No prompt at all: never forwarded as an empty messages/contents array
    // (the upstream answers a cryptic 400 instead).
    for (const shape of [
      { model: 'm', stream: false },
      { model: 'm', previous_response_id: 'resp_1', stream: false },
    ]) {
      for (const protocol of ['chat', 'messages', 'google']) {
        assert.throws(
          () => translateRequest(protocol, JSON.parse(JSON.stringify(shape))),
          (err) => err && err.code === 'ROSETTA_EMPTY_REQUEST',
          `${protocol} must reject ${JSON.stringify(shape)}`,
        );
      }
    }
    // An instructions-only turn keeps its text: the system prompt stays where
    // the target has one, and is carried into messages when otherwise empty.
    const chat = translateRequest('chat', { model: 'm', instructions: 'be nice' }).request;
    assert.ok(JSON.stringify(chat).includes('be nice'));
    const messages = translateRequest('messages', { model: 'm', instructions: 'be nice' }).request;
    assert.equal(messages.system, 'be nice');
    assert.equal(messages.messages.length, 1, 'the prompt is carried into messages');
    const google = translateRequest('google', { model: 'm', instructions: 'be nice' }).request;
    assert.equal(google.contents.length, 1, 'the prompt is carried into contents');
  });

  it('preserves an already-chat-shaped source prompt for every target', () => {
    // The host can send aux/warming calls on the chat wire path: translating
    // that body as Responses dropped its prompt and produced an empty
    // upstream request.
    const chatBody = {
      model: 'm',
      messages: [{ role: 'user', content: 'keep me' }],
      stream: false,
    };
    for (const protocol of ['chat', 'messages', 'google', 'responses']) {
      const out = translateRequest(protocol, JSON.parse(JSON.stringify(chatBody)));
      assert.equal(out.protocol, protocol);
      assert.match(JSON.stringify(out.request), /keep me/, `${protocol} must keep the prompt`);
    }
    // chat target is a verbatim passthrough (model id is rewritten by the proxy)
    const chatOut = translateRequest('chat', JSON.parse(JSON.stringify(chatBody))).request;
    assert.deepEqual(chatOut.messages, [{ role: 'user', content: 'keep me' }]);
  });

  it('reports an empty prompt explicitly instead of sending it', () => {
    assert.throws(
      () => translateRequest('chat', { model: 'm', messages: [] }),
      (err) => err && err.code === 'ROSETTA_EMPTY_REQUEST',
    );
  });

  it('throws on unsupported target protocol', () => {
    assert.throws(() => translateRequest('bogus', { model: 'm', input: [] }), /unsupported target protocol/);
  });

  it('maps Gemini SDK config to REST body', () => {
    const rest = geminiSdkToRest({
      model: 'm',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      config: { systemInstruction: { parts: [{ text: 'sys' }] }, temperature: 0.2, tools: [{ functionDeclarations: [] }], thinkingConfig: { thinkingBudget: 10 } },
    });
    assert.deepEqual(rest.systemInstruction, { parts: [{ text: 'sys' }] });
    assert.deepEqual(rest.tools, [{ functionDeclarations: [] }]);
    assert.deepEqual(rest.generationConfig, { temperature: 0.2, thinkingConfig: { thinkingBudget: 10 } });
    assert.equal(rest.model, undefined);
  });

  it('builds target upstream paths', () => {
    assert.equal(targetUpstreamPath('chat'), '/chat/completions');
    assert.equal(targetUpstreamPath('messages'), '/messages');
    assert.equal(targetUpstreamPath('responses'), '/responses');
    assert.equal(targetUpstreamPath('google', { model: 'gemini-3-flash', stream: false }), '/v1beta/models/gemini-3-flash:generateContent');
    assert.equal(targetUpstreamPath('google', { model: 'gemini-3-flash', stream: true }), '/v1beta/models/gemini-3-flash:streamGenerateContent?alt=sse');
  });

  it('serializes responses events and parses SSE', () => {
    const sse = serializeResponsesEvent({ type: 'response.created', response: { id: 'r1' } });
    assert.match(sse, /^event: response\.created\n/);
    const parsed = parseSSE(sse);
    assert.equal(parsed.events.length, 1);
    assert.equal(parsed.events[0].event, 'response.created');
    assert.match(parsed.events[0].data, /"r1"/);
  });

  it('parses upstream SSE events per protocol', () => {
    const chat = parseUpstreamSSEEvent('chat', { data: '{"id":"1","object":"chat.completion.chunk"}' });
    assert.equal(chat.object, 'chat.completion.chunk');
    assert.equal(parseUpstreamSSEEvent('chat', { data: '[DONE]' }), null);
    const msg = parseUpstreamSSEEvent('messages', { event: 'content_block_delta', data: '{"delta":{"type":"text_delta","text":"hi"}}' });
    assert.equal(msg.type, 'content_block_delta');
  });

  it('round-trips a chat completion response to Responses shape', () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }] };
    const { converter } = translateRequest('chat', req);
    const resp = translateResponse('chat', converter, {
      id: 'chatcmpl-1', object: 'chat.completion', created: 1, model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    assert.equal(resp.object, 'response');
    assert.equal(resp.output_text, 'hello');
  });

  it('translates tool-call request and response (chat target)', () => {
    const req = {
      model: 'm',
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'weather?' }] }],
      tools: [{ type: 'function', name: 'get_weather', description: 'Get weather', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
    };
    const { protocol, request, converter } = translateRequest('chat', req);
    assert.equal(protocol, 'chat');
    assert.ok(Array.isArray(request.tools));
    const resp = translateResponse('chat', converter, {
      id: 'chatcmpl-2', object: 'chat.completion', created: 1, model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{ id: 'call1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"NYC"}' } }] }, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    assert.equal(resp.object, 'response');
    assert.ok(Array.isArray(resp.output));
  });

  it('translates streaming chat events to Responses SSE events', async () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: true };
    const { converter } = translateRequest('chat', req);
    async function* chunks() {
      yield { id:'c1',object:'chat.completion.chunk',created:1,model:'m',choices:[{index:0,delta:{role:'assistant',content:'hi'},finish_reason:null}] };
      yield { id:'c1',object:'chat.completion.chunk',created:1,model:'m',choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2} };
    }
    const types = [];
    for await (const ev of converter.convertStream(chunks())) types.push(ev.type);
    assert.ok(types.includes('response.created'));
    assert.ok(types.includes('response.completed'));
  });

  it('unsupported translation target fails explicitly', () => {
    assert.throws(() => translateRequest('systemone', { model: 'm', input: [] }), (err) => err && err.code === 'ROSETTA_UNSUPPORTED_PROTOCOL');
  });

  it('preserves multimodal image input (chat target)', () => {
    const req = {
      model: 'm',
      input: [{ role: 'user', content: [
        { type: 'input_text', text: 'describe this' },
        { type: 'input_image', image_url: 'https://example.test/pic.png' },
      ] }],
    };
    const { request } = translateRequest('chat', req);
    const parts = request.messages[0].content;
    assert.ok(parts.some((p) => p.type === 'text' && p.text === 'describe this'));
    assert.ok(parts.some((p) => p.type === 'image_url' && p.image_url.url === 'https://example.test/pic.png'));
  });

  it('preserves tool calls and tool results for every target', () => {
    const req = {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'weather?' }] },
        { type: 'function_call', call_id: 'c1', name: 'get_weather', arguments: '{}' },
        { type: 'function_call_output', call_id: 'c1', output: 'sunny' },
      ],
      tools: [{ type: 'function', name: 'get_weather', parameters: { type: 'object' } }],
    };
    const chat = translateRequest('chat', req).request;
    assert.ok(chat.messages.some((m) => m.role === 'assistant' && Array.isArray(m.tool_calls)));
    assert.ok(chat.messages.some((m) => m.role === 'tool' && m.content === 'sunny'));
    const messages = translateRequest('messages', req).request;
    assert.ok(messages.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'tool_use')));
    assert.ok(messages.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'tool_result' && p.content[0].text === 'sunny')));
    const google = translateRequest('google', req).request;
    assert.ok(google.contents.some((c) => c.parts.some((p) => p.functionCall)));
    assert.ok(google.contents.some((c) => c.parts.some((p) => p.functionResponse)));
  });

  it('rejects unrepresentable content parts instead of silently dropping them', () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'keep me' }, { type: 'mystery_part', payload: 'x' }] }] };
    for (const protocol of ['chat', 'messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, req),
        (err) => err && err.code === 'ROSETTA_UNSUPPORTED_FEATURE' && err.message.includes('mystery_part'),
        `${protocol} must fail explicitly`,
      );
    }
  });

  it('translates streaming tool-call deltas, completion and usage', async () => {
    const req = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'weather?' }] }], stream: true };
    const { converter } = translateRequest('chat', req);
    async function* chunks() {
      yield { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: [{ index: 0, id: 'call1', type: 'function', function: { name: 'get_weather', arguments: '' } }] }, finish_reason: null }] };
      yield { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":"NYC"}' } }] }, finish_reason: null }] };
      yield { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } };
    }
    const events = [];
    for await (const ev of converter.convertStream(chunks())) events.push(ev);
    const types = events.map((e) => e.type);
    for (const t of ['response.created', 'response.output_item.added', 'response.function_call_arguments.delta', 'response.function_call_arguments.done', 'response.output_item.done', 'response.completed']) {
      assert.ok(types.includes(t), `missing ${t}`);
    }
    const done = events.find((e) => e.type === 'response.completed');
    assert.equal(done.response.output[0].name, 'get_weather');
    assert.equal(done.response.output[0].arguments, '{"city":"NYC"}');
    assert.equal(done.response.usage.total_tokens, 5);
  });
});
