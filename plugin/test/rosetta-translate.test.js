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
  validateTranslateRequest,
  MAX_SSE_BUFFER_LENGTH,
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

  // P9: whole-document validation (items / tool definitions), chat-source
  // parity, and SSE robustness. Unsupported semantics must be rejected with
  // ROSETTA_UNSUPPORTED_FEATURE so the proxy fails over, never dropped.
  const isUnsupported = (needle) => (err) =>
    err && err.code === 'ROSETTA_UNSUPPORTED_FEATURE' && err.message.includes(needle);
  const userText = { role: 'user', content: [{ type: 'input_text', text: 'hi' }] };

  it('(a) google rejects hosted tool definitions instead of silently dropping them', () => {
    for (const type of ['web_search', 'web_search_preview', 'file_search', 'code_interpreter', 'mcp']) {
      const req = { model: 'm', input: [userText], tools: [{ type }] };
      assert.throws(
        () => translateRequest('google', req),
        isUnsupported(type),
        `google must reject hosted tool ${type}`,
      );
    }
    // web_search is represented on chat/messages, so it is preserved there:
    const chatReq = translateRequest('chat', { model: 'm', input: [userText], tools: [{ type: 'web_search_preview', search_context_size: 'high' }] }).request;
    assert.equal(chatReq.web_search_options.search_context_size, 'high');
    const msgReq = translateRequest('messages', { model: 'm', input: [userText], tools: [{ type: 'web_search_preview' }] }).request;
    assert.ok(msgReq.tools.some((t) => t.type === 'web_search_20250305'), 'messages keeps a real web_search tool');
    // Hosted types no target represents are rejected everywhere:
    for (const protocol of ['chat', 'messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, { model: 'm', input: [userText], tools: [{ type: 'file_search' }] }),
        isUnsupported('file_search'),
        `${protocol} must reject file_search`,
      );
    }
  });

  it('(a2) custom/unknown tool definitions and forced hosted tool_choice are rejected per target', () => {
    // custom definitions: chat maps them, messages/google drop them.
    assert.ok(translateRequest('chat', { model: 'm', input: [userText], tools: [{ type: 'custom', name: 'patch' }] }).request.tools.length === 1);
    for (const protocol of ['messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, { model: 'm', input: [userText], tools: [{ type: 'custom', name: 'patch' }] }),
        isUnsupported('custom'),
        `${protocol} must reject custom tool definitions`,
      );
    }
    assert.throws(
      () => translateRequest('chat', { model: 'm', input: [userText], tools: [{ type: 'brand_new_hosted' }] }),
      isUnsupported('brand_new_hosted'),
    );
    // A forced hosted choice is coerced to 'auto' by the converters: reject.
    for (const protocol of ['chat', 'messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, { model: 'm', input: [userText], tools: [{ type: 'web_search_preview' }], tool_choice: { type: 'web_search_preview' } }),
        (err) => err && err.code === 'ROSETTA_UNSUPPORTED_FEATURE',
        `${protocol} must reject a forced hosted tool_choice`,
      );
      // ... while a forced function choice is preserved on every target.
      assert.doesNotThrow(() => translateRequest(protocol, {
        model: 'm', input: [userText],
        tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }],
        tool_choice: { type: 'function', name: 'f' },
      }));
    }
    // allowed_tools: messages/google converters silently coerce it to 'auto'
    // even when every nested definition is a plain function, so the choice
    // itself must be rejected there; chat preserves it.
    const allowedTools = {
      model: 'm', input: [userText],
      tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }],
      tool_choice: { type: 'allowed_tools', mode: 'required', tools: [{ type: 'function', name: 'f' }] },
    };
    assert.doesNotThrow(() => translateRequest('chat', JSON.parse(JSON.stringify(allowedTools))), 'chat preserves allowed_tools');
    for (const protocol of ['messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, JSON.parse(JSON.stringify(allowedTools))),
        isUnsupported('allowed_tools'),
        `${protocol} must reject allowed_tools it would coerce to auto`,
      );
    }
    // Chat-source allowed_tools is accepted for responses (Chat->Responses
    // preserves it) and rejected for messages/google.
    const chatAllowed = {
      model: 'm', messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'f', parameters: { type: 'object' } } }],
      tool_choice: { type: 'allowed_tools', allowed_tools: { mode: 'required', tools: [{ type: 'function', function: { name: 'f' } }] } },
    };
    assert.doesNotThrow(() => validateTranslateRequest('responses', chatAllowed));
    for (const protocol of ['messages', 'google']) {
      assert.throws(() => validateTranslateRequest(protocol, JSON.parse(JSON.stringify(chatAllowed))), isUnsupported('allowed_tools'));
    }
  });

  it('(b) reasoning items are preserved on chat or rejected per target; function_call items are preserved', () => {
    const withSummary = {
      model: 'm',
      input: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'think' }] }, userText],
    };
    const chat = translateRequest('chat', JSON.parse(JSON.stringify(withSummary))).request;
    assert.ok(chat.messages.some((m) => m.reasoning_content === 'think'), 'chat preserves the summary');
    // Reasoning summaries are dropped (not rejected) on every non-chat
    // target; only chat preserves them.
    for (const protocol of ['messages', 'google']) {
      const out = translateRequest(protocol, JSON.parse(JSON.stringify(withSummary)));
      assert.ok(!JSON.stringify(out.request).includes('think'), `${protocol} drops the reasoning summary`);
    }
    // Opaque encrypted reasoning (not the Gemini signature envelope) is
    // silently ignored/dropped by every translated target, so all reject it.
    const withEncrypted = {
      model: 'm',
      input: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'think' }], encrypted_content: 'opaque' }, userText],
    };
    for (const protocol of ['chat', 'messages', 'google']) {
      assert.throws(() => translateRequest(protocol, JSON.parse(JSON.stringify(withEncrypted))), isUnsupported('reasoning'));
    }
    // Raw reasoning content is dropped by every converter: chat rejects it
    // (fail-closed for chat), every other target drops it silently.
    for (const protocol of ['chat', 'messages', 'google']) {
      if (protocol === 'chat') {
        assert.throws(
          () => translateRequest(protocol, { model: 'm', input: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'secret think' }] }, userText] }),
          isUnsupported('reasoning:content'),
          `${protocol} must reject reasoning_text content`,
        );
      } else {
        const out = translateRequest(protocol, { model: 'm', input: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'secret think' }] }, userText] });
        assert.ok(!JSON.stringify(out.request).includes('secret think'), `${protocol} drops the reasoning content`);
      }
      assert.doesNotThrow(() => translateRequest(protocol, { model: 'm', input: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: '' }] }, userText] }));
    }
    // Round-trip: a Gemini response translated to Responses carries its
    // thought signatures in a reasoning item's encrypted_content envelope;
    // that signed item must be accepted back for google (and only google),
    // with the signature restored onto the function call part.
    const { converter: googleConverter } = translateRequest('google', {
      model: 'm', input: [userText], tools: [{ type: 'function', name: 'get_weather', parameters: { type: 'object' } }],
    });
    const geminiResponse = translateResponse('google', googleConverter, {
      candidates: [{
        content: {
          role: 'model',
          parts: [
            { text: 'thinking...', thought: true, thoughtSignature: 'sig-text-123' },
            { functionCall: { name: 'get_weather', args: { city: 'NYC' } }, thoughtSignature: 'sig-fc-456' },
          ],
        },
        finishReason: 'STOP',
      }],
      usageMetadata: { promptTokenCount: 10, candidateTokenCount: 5, totalTokenCount: 15 },
    });
    const signed = geminiResponse.output.find((i) => i.type === 'reasoning' && i.encrypted_content);
    const signedCall = geminiResponse.output.find((i) => i.type === 'function_call');
    assert.ok(signed.encrypted_content.startsWith('rosetta:gemini:signatures:v1:'), 'signed reasoning item uses the Gemini envelope');
    assert.doesNotThrow(() => validateTranslateRequest('google', { model: 'm', input: [signed, userText] }));
    for (const protocol of ['chat', 'messages']) {
      assert.throws(() => validateTranslateRequest(protocol, { model: 'm', input: [signed, userText] }), isUnsupported('reasoning'));
    }
    const roundTripped = translateRequest('google', {
      model: 'm',
      input: [
        signed,
        signedCall,
        { type: 'function_call_output', call_id: signedCall.call_id, output: 'sunny' },
        { role: 'user', content: [{ type: 'input_text', text: 'and tomorrow?' }] },
      ],
      tools: [{ type: 'function', name: 'get_weather', parameters: { type: 'object' } }],
    }).request;
    assert.match(JSON.stringify(roundTripped), /"thoughtSignature":"sig-fc-456"/, 'the Gemini signature round-trips onto the function call');
    // An empty reasoning item carries no semantics: dropping it loses nothing.
    for (const protocol of ['chat', 'messages', 'google']) {
      assert.doesNotThrow(() => translateRequest(protocol, { model: 'm', input: [{ type: 'reasoning', summary: [] }, userText] }));
    }
    // Hosted-call / reference / custom-call items are dropped by the library:
    for (const protocol of ['chat', 'messages', 'google']) {
      for (const item of [
        { type: 'web_search_call', id: 'ws1', action: { type: 'search', query: 'q' } },
        { type: 'custom_tool_call', call_id: 'c1', name: 'patch', input: 'x' },
        { type: 'item_reference', id: 'x1' },
      ]) {
        assert.throws(
          () => translateRequest(protocol, { model: 'm', input: [item, userText] }),
          (err) => err && err.code === 'ROSETTA_UNSUPPORTED_FEATURE',
          `${protocol} must reject ${item.type} items`,
        );
      }
    }
  });

  it('(c) the chat-source path goes through the same whole-document validation', () => {
    const chatWith = (extra) => ({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...extra });
    // Hosted tool definitions in a chat body: google (and the other chat
    // converters, which only read function definitions) reject explicitly.
    for (const protocol of ['google', 'messages', 'responses']) {
      assert.throws(
        () => translateRequest(protocol, chatWith({ tools: [{ type: 'web_search_preview' }] })),
        isUnsupported('web_search'),
        `chat-source web_search must be rejected for ${protocol}`,
      );
    }
    // ... while a chat passthrough forwards it verbatim (no translation loss).
    assert.doesNotThrow(() => translateRequest('chat', chatWith({ tools: [{ type: 'web_search_preview' }] })));
    // Unknown chat content parts are rejected on every target, not dropped
    // (responses/google) or replaced with placeholder text (messages).
    for (const protocol of ['chat', 'messages', 'google', 'responses']) {
      assert.throws(
        () => translateRequest(protocol, { model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'keep me' }, { type: 'mystery_chat', payload: 'x' }] }] }),
        isUnsupported('mystery_chat'),
        `chat-source mystery part must be rejected for ${protocol}`,
      );
    }
    // reasoning_content on an assistant message survives only a chat
    // passthrough; every converter drops it on the translated targets.
    const withReasoning = {
      model: 'm',
      messages: [
        { role: 'assistant', reasoning_content: 'think', content: 'prev' },
        { role: 'user', content: 'hi' },
      ],
    };
    assert.doesNotThrow(() => translateRequest('chat', JSON.parse(JSON.stringify(withReasoning))));
    for (const protocol of ['messages', 'google', 'responses']) {
      const out = translateRequest(protocol, JSON.parse(JSON.stringify(withReasoning)));
      assert.ok(!JSON.stringify(out.request).includes('think'), `${protocol} drops the message reasoning_content`);
    }
    // Custom tool_calls from chat: preserved to responses/messages, dropped
    // by google, so google rejects and the others accept.
    const withCustomCall = {
      model: 'm',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'custom', custom: { name: 'patch', input: 'x' } }] },
        { role: 'user', content: 'next' },
      ],
    };
    assert.doesNotThrow(() => translateRequest('messages', JSON.parse(JSON.stringify(withCustomCall))));
    assert.doesNotThrow(() => translateRequest('responses', JSON.parse(JSON.stringify(withCustomCall))));
    assert.throws(() => translateRequest('google', JSON.parse(JSON.stringify(withCustomCall))), isUnsupported('custom'));
    // Custom tool definitions + custom tool_choice in a chat body: preserved
    // by Chat->Responses, dropped by Chat->messages/google, so only
    // responses accepts them.
    const withCustomDef = chatWith({
      tools: [{ type: 'custom', custom: { name: 'patch', description: 'patch files', format: { type: 'text' } } }],
      tool_choice: { type: 'custom', custom: { name: 'patch' } },
    });
    const customToResponses = translateRequest('responses', JSON.parse(JSON.stringify(withCustomDef))).request;
    assert.equal(customToResponses.tools[0].type, 'custom', 'Chat->Responses preserves the custom definition');
    assert.equal(customToResponses.tools[0].name, 'patch');
    assert.deepEqual(customToResponses.tool_choice, { type: 'custom', name: 'patch' }, 'Chat->Responses preserves the custom tool_choice');
    for (const protocol of ['messages', 'google']) {
      assert.throws(
        () => translateRequest(protocol, JSON.parse(JSON.stringify(withCustomDef))),
        isUnsupported('custom'),
        `chat-source custom definitions must be rejected for ${protocol}`,
      );
    }
    // Function tools/tool_calls in a chat body remain valid everywhere.
    assert.doesNotThrow(() => translateRequest('google', {
      model: 'm',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: 'ok' },
      ],
      tools: [{ type: 'function', function: { name: 'f', parameters: { type: 'object' } } }],
    }));
    // validateTranslateRequest is directly usable and agrees:
    assert.throws(() => validateTranslateRequest('google', chatWith({ web_search_options: {} })), isUnsupported('web_search'));
  });

  it('(d) parseSSE splits on CRLF/CR/LF block terminators, incrementally', () => {
    const crlf = parseSSE('event: response.created\r\ndata: {"id":"r1"}\r\n\r\n');
    assert.equal(crlf.events.length, 1);
    assert.equal(crlf.events[0].event, 'response.created');
    assert.match(crlf.events[0].data, /"r1"/);
    assert.equal(crlf.rest, '');
    // CR-only and mixed terminators:
    assert.equal(parseSSE('data: {"a":1}\r\rdata: {"b":2}\n\n').events.length, 2);
    assert.equal(parseSSE('data: {"a":1}\r\n\n').events.length, 1);
    assert.equal(parseSSE('data: {"a":1}\n\r\n').events.length, 1);
    // Incremental: a partial block (and a partial CRLF terminator) stays in
    // `rest` until the blank line actually arrives.
    const first = parseSSE('data: {"a":1}\r\n');
    assert.equal(first.events.length, 0);
    const second = parseSSE(first.rest + '\r\n');
    assert.equal(second.events.length, 1);
    assert.match(second.events[0].data, /"a":1/);
    const splitTerminator = parseSSE('data: {"a":1}\r\n\r');
    assert.equal(splitTerminator.events.length, 0);
    assert.equal(parseSSE(splitTerminator.rest + '\n').events.length, 1);
    // Multi-line data joined across CRLF lines:
    const multi = parseSSE('data: {"a":\r\ndata: 1}\r\n\r\n');
    assert.equal(multi.events[0].data, '{"a":\n1}');
  });

  it('(d2) parseSSE bounds an unterminated buffer instead of growing forever', () => {
    assert.doesNotThrow(() => parseSSE('data: ' + 'x'.repeat(1024)));
    assert.throws(
      () => parseSSE('data: ' + 'x'.repeat(MAX_SSE_BUFFER_LENGTH + 1)),
      (err) => err && err.code === 'ROSETTA_SSE_BUFFER_OVERFLOW',
    );
    // A complete event followed by an oversize unterminated tail also fails:
    assert.throws(
      () => parseSSE('data: {}\n\n' + 'y'.repeat(MAX_SSE_BUFFER_LENGTH + 1)),
      (err) => err && err.code === 'ROSETTA_SSE_BUFFER_OVERFLOW',
    );
    // A lower caller-supplied cap is honoured:
    assert.throws(
      () => parseSSE('x'.repeat(64), 16),
      (err) => err && err.code === 'ROSETTA_SSE_BUFFER_OVERFLOW',
    );
  });

  it('(e) malformed upstream SSE chunks surface as errors instead of vanishing', () => {
    assert.throws(
      () => parseUpstreamSSEEvent('chat', { data: '{not json' }),
      (err) => err && err.code === 'ROSETTA_INVALID_SSE_EVENT',
    );
    assert.throws(
      () => parseUpstreamSSEEvent('google', { data: '123' }),
      (err) => err && err.code === 'ROSETTA_INVALID_SSE_EVENT',
    );
    // The benign sentinels keep their existing behaviour:
    assert.equal(parseUpstreamSSEEvent('chat', { data: '[DONE]' }), null);
    assert.equal(parseUpstreamSSEEvent('chat', { data: '' }), null);
    assert.equal(parseUpstreamSSEEvent('chat', { data: '{"id":"1"}' }).id, '1');
  });
});
