'use strict';

/**
 * llm-bridge fallback translator for auto-rosetta.
 *
 * Used only when Rosetta translation fails. Keeps the same protocol naming as
 * rosetta-translate.js (chat/messages/google/responses). Never logs bodies.
 */

function loadBridge() {
  return require('llm-bridge');
}

const PROTOCOL_TO_BRIDGE = {
  chat: 'openai',
  messages: 'anthropic',
  google: 'google',
  responses: 'openai-responses',
};

function bridgeProvider(protocol) {
  const p = String(protocol ?? '').trim().toLowerCase();
  return PROTOCOL_TO_BRIDGE[p] || null;
}

function sourceShape(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'responses';
  if (Array.isArray(body.messages)) return 'chat';
  return 'responses';
}

function normalizeTargetProtocol(protocol) {
  const p = String(protocol ?? '').trim().toLowerCase();
  if (!p || p === 'responses') return 'responses';
  if (p === 'chat' || p === 'chat-completions' || p === 'openai-compatible') return 'chat';
  if (p === 'messages' || p === 'anthropic') return 'messages';
  if (p === 'google' || p === 'gemini') return 'google';
  return p;
}

function canTranslateTarget(protocol) {
  const p = normalizeTargetProtocol(protocol);
  return Boolean(bridgeProvider(p));
}

function makeError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function translateRequest(targetProtocol, sourceRequest) {
  const p = normalizeTargetProtocol(targetProtocol);
  const to = bridgeProvider(p);
  if (!to) throw makeError(`llm-bridge: unsupported target protocol '${String(targetProtocol)}'`, 'LLM_BRIDGE_UNSUPPORTED_PROTOCOL');

  const shape = sourceShape(sourceRequest);
  const from = shape === 'chat' ? 'openai' : 'openai-responses';
  const stream = Boolean(sourceRequest?.stream);

  // Same-protocol no-op for chat-shaped source targeting chat.
  if (shape === 'chat' && p === 'chat') {
    return { protocol: p, request: sourceRequest, stream, bridge: true };
  }

  const bridge = loadBridge();
  const translated = bridge.translateBetweenProviders(from, to, sourceRequest);
  if (!translated || typeof translated !== 'object') {
    throw makeError('llm-bridge: request translation returned invalid result', 'LLM_BRIDGE_INVALID_RESULT');
  }
  // Ensure model is not lost; proxy sets it after.
  return { protocol: p, request: translated, stream, bridge: true };
}

function translateResponse(targetProtocol, upstreamResponse, hostProtocol = 'responses') {
  const p = normalizeTargetProtocol(targetProtocol);
  const from = bridgeProvider(p);
  if (!from) throw makeError(`llm-bridge: unsupported source protocol '${String(targetProtocol)}'`, 'LLM_BRIDGE_UNSUPPORTED_PROTOCOL');
  const to = hostProtocol === 'chat' ? 'openai' : 'openai-responses';
  if (p === 'responses' && to === 'openai-responses') return upstreamResponse;
  if (p === 'chat' && to === 'openai') return upstreamResponse;
  const bridge = loadBridge();
  const out = bridge.translateBetweenProviders(from, to, upstreamResponse);
  if (!out || typeof out !== 'object') {
    throw makeError('llm-bridge: response translation returned invalid result', 'LLM_BRIDGE_INVALID_RESULT');
  }
  return out;
}

async function readWebStreamToString(stream) {
  if (!stream) return '';
  if (typeof stream === 'string') return stream;
  // Web ReadableStream
  if (typeof stream.getReader === 'function') {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let out = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out += typeof value === 'string' ? value : decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return out;
  }
  // Async iterable
  if (typeof stream[Symbol.asyncIterator] === 'function') {
    const decoder = new TextDecoder();
    let out = '';
    for await (const chunk of stream) {
      out += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    }
    out += decoder.decode();
    return out;
  }
  return String(stream);
}

function webStreamFromString(text) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(String(text ?? '')));
      controller.close();
    },
  });
}


function sseData(obj) {
  return `data: ${JSON.stringify(obj)}\n\n`;
}
function sseEvent(event, obj) {
  return `event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`;
}

function assertChatJsonTerminalSuccess(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  if (r.error) {
    throw makeError('llm-bridge: chat JSON response contains error; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
  const choice = Array.isArray(r.choices) && r.choices[0] ? r.choices[0] : null;
  if (!choice) {
    throw makeError('llm-bridge: chat JSON response missing choices; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
  const finish = choice.finish_reason;
  if (!finish || typeof finish !== 'string') {
    throw makeError('llm-bridge: chat JSON response missing finish_reason; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
}

function chatJsonToSse(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  assertChatJsonTerminalSuccess(r);
  const choice = Array.isArray(r.choices) && r.choices[0] ? r.choices[0] : {};
  const msg = choice.message && typeof choice.message === 'object' ? choice.message : {};
  const base = { id: r.id || '', object: 'chat.completion.chunk', created: r.created || 0, model: r.model || '' };
  const delta = {};
  if (msg.role) delta.role = msg.role;
  if (msg.content !== undefined && msg.content !== null) delta.content = msg.content;
  if (Array.isArray(msg.tool_calls)) {
    delta.tool_calls = msg.tool_calls.map((tc, i) => ({ index: i, ...tc }));
  }
  if (msg.refusal !== undefined && msg.refusal !== null) delta.refusal = msg.refusal;
  const chunks = [];
  chunks.push({ ...base, choices: [{ index: 0, delta, finish_reason: null }] });
  const last = { ...base, choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason }] };
  if (r.usage) last.usage = r.usage;
  chunks.push(last);
  return chunks.map(sseData).join('') + 'data: [DONE]\n\n';
}

function assertResponsesJsonTerminalSuccess(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  if (r.error) {
    throw makeError('llm-bridge: responses JSON contains error; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
  const status = String(r.status || '').toLowerCase();
  if (status === 'failed' || status === 'incomplete' || status === 'cancelled') {
    throw makeError(`llm-bridge: responses JSON status '${status}'; refusing to synthesize success`, 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
  if (r.incomplete_details) {
    throw makeError('llm-bridge: responses JSON has incomplete_details; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
}

function responsesJsonToSse(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  assertResponsesJsonTerminalSuccess(r);
  let out = '';
  const output = Array.isArray(r.output) ? r.output : [];
  output.forEach((item, outputIndex) => {
    out += sseEvent('response.output_item.done', { type: 'response.output_item.done', output_index: outputIndex, item });
  });
  out += sseEvent('response.completed', { type: 'response.completed', response: r });
  return out;
}

function assertAnthropicJsonTerminalSuccess(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  if (r.type === 'error' || r.error) {
    throw makeError('llm-bridge: anthropic JSON response contains error; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
  if (!r.stop_reason || typeof r.stop_reason !== 'string') {
    throw makeError('llm-bridge: anthropic JSON response missing stop_reason; refusing to synthesize success', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
  }
}

function anthropicJsonToSse(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  assertAnthropicJsonTerminalSuccess(r);
  const content = Array.isArray(r.content) ? r.content : [];
  let out = '';
  out += sseEvent('message_start', { type: 'message_start', message: { id: r.id, type: 'message', role: r.role || 'assistant', model: r.model, content: [], stop_reason: null, usage: r.usage || {} } });
  content.forEach((block, index) => {
    if (!block || typeof block !== 'object') return;
    if (block.type === 'text') {
      out += sseEvent('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      out += sseEvent('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: String(block.text ?? '') } });
      out += sseEvent('content_block_stop', { type: 'content_block_stop', index });
    } else if (block.type === 'tool_use') {
      out += sseEvent('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      out += sseEvent('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input ?? {}) } });
      out += sseEvent('content_block_stop', { type: 'content_block_stop', index });
    } else {
      // Unknown block type: fail closed rather than flattening required content into text.
      throw makeError(`llm-bridge: unsupported anthropic content block '${String(block.type ?? '')}' for JSON fallback`, 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
    }
  });
  out += sseEvent('message_delta', { type: 'message_delta', delta: { stop_reason: r.stop_reason }, usage: r.usage || {} });
  out += sseEvent('message_stop', { type: 'message_stop' });
  return out;
}

function googleJsonToSse(resp) {
  return sseData(resp && typeof resp === 'object' ? resp : {});
}

function synthesizeUpstreamSSE(protocol, json) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'chat') return chatJsonToSse(json);
  if (p === 'messages') return anthropicJsonToSse(json);
  if (p === 'google') return googleJsonToSse(json);
  if (p === 'responses') return responsesJsonToSse(json);
  throw makeError(`llm-bridge: cannot synthesize SSE for protocol '${p}'`, 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
}
function pickParser(bridge, protocol) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'chat') return bridge.parseOpenAIStream;
  if (p === 'messages') return bridge.parseAnthropicStream;
  if (p === 'google') return bridge.parseGoogleStream;
  if (p === 'responses') return bridge.parseOpenAIResponsesStream;
  return null;
}

function pickEmitter(bridge, hostProtocol) {
  return hostProtocol === 'chat' ? bridge.emitOpenAIStream : bridge.emitOpenAIResponsesStream;
}


function parseSseEvents(text) {
  const events = [];
  const blocks = String(text ?? '').split(/\r\n\r\n|\n\n|\r\r/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = '';
    const data = [];
    for (const line of block.split(/\r\n|\n|\r/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    events.push({ event, data: data.join('\n') });
  }
  return events;
}

function reconstructResponsesJsonFromSse(sseText) {
  const events = parseSseEvents(sseText);
  let completed = null;
  const outputByIndex = new Map();
  for (const ev of events) {
    const raw = String(ev.data ?? '').trim();
    if (!raw || raw === '[DONE]') continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    const type = String(obj?.type || ev.event || '').trim();
    if (type === 'response.output_item.done' && obj.item && typeof obj.item === 'object') {
      const idx = Number.isInteger(obj.output_index) ? obj.output_index : outputByIndex.size;
      outputByIndex.set(idx, obj.item);
    } else if (type === 'response.completed' && obj.response && typeof obj.response === 'object') {
      completed = obj.response;
    } else if (type === 'response.failed') {
      const err = makeError('llm-bridge: translated stream ended with response.failed', 'LLM_BRIDGE_STREAM_FAILED');
      err.response = obj.response;
      throw err;
    } else if (type === 'error') {
      const msg = obj?.error?.message || obj?.message || 'llm-bridge: translated stream error';
      throw makeError(String(msg), 'LLM_BRIDGE_STREAM_ERROR');
    }
  }
  if (!completed) throw makeError('llm-bridge: translated SSE missing response.completed', 'LLM_BRIDGE_INCOMPLETE_STREAM');
  const out = { ...completed };
  const items = [...outputByIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  if (items.length > 0) out.output = items;
  if (!Array.isArray(out.output)) out.output = [];
  return out;
}

function reconstructChatJsonFromSse(sseText) {
  const events = parseSseEvents(sseText);
  let id = '';
  let model = '';
  let created = 0;
  let finishReason = null;
  let usage = undefined;
  let role = 'assistant';
  let content = '';
  const toolCalls = new Map();
  let sawDone = false;
  let sawError = false;
  let errMsg = '';

  for (const ev of events) {
    const raw = String(ev.data ?? '').trim();
    if (!raw) continue;
    if (raw === '[DONE]') { sawDone = true; continue; }
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    if (obj && obj.error) {
      sawError = true;
      errMsg = obj.error?.message || obj.error || errMsg;
      continue;
    }
    if (obj?.id) id = obj.id;
    if (obj?.model) model = obj.model;
    if (obj?.created) created = obj.created;
    if (obj?.usage) usage = obj.usage;
    const choice = Array.isArray(obj?.choices) ? obj.choices[0] : null;
    const delta = choice?.delta || choice?.message || {};
    if (delta.role) role = delta.role;
    if (typeof delta.content === 'string') content += delta.content;
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = Number.isInteger(tc.index) ? tc.index : toolCalls.size;
        const prev = toolCalls.get(idx) || { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (tc.id) prev.id = tc.id;
        if (tc.type) prev.type = tc.type;
        if (tc.function?.name) prev.function.name = tc.function.name;
        if (typeof tc.function?.arguments === 'string') prev.function.arguments += tc.function.arguments;
        toolCalls.set(idx, prev);
      }
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  }

  if (sawError) throw makeError(`llm-bridge: translated chat stream error (${errMsg || 'unknown'})`, 'LLM_BRIDGE_STREAM_ERROR');
  if (!finishReason && !sawDone) {
    throw makeError('llm-bridge: translated chat SSE missing terminal finish_reason/[DONE]', 'LLM_BRIDGE_INCOMPLETE_STREAM');
  }
  const message = { role, content: content || null };
  const tcs = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  if (tcs.length > 0) message.tool_calls = tcs;
  const out = {
    id,
    object: 'chat.completion',
    created,
    model,
    choices: [{ index: 0, message, finish_reason: finishReason || 'stop' }],
  };
  if (usage) out.usage = usage;
  return out;
}

function hasResponsesTerminalSse(sseText) {
  const events = parseSseEvents(sseText);
  return events.some((ev) => {
    const raw = String(ev.data ?? '').trim();
    if (!raw || raw === '[DONE]') return false;
    try {
      const obj = JSON.parse(raw);
      const type = String(obj?.type || ev.event || '');
      return type === 'response.completed' || type === 'response.failed' || type === 'response.incomplete' || type === 'error';
    } catch { return false; }
  });
}

function hasChatTerminalSse(sseText) {
  const events = parseSseEvents(sseText);
  let sawDone = false;
  let sawFinish = false;
  let sawError = false;
  for (const ev of events) {
    const raw = String(ev.data ?? '').trim();
    if (!raw) continue;
    if (raw === '[DONE]') { sawDone = true; continue; }
    try {
      const obj = JSON.parse(raw);
      if (obj && obj.error) sawError = true;
      const choice = Array.isArray(obj?.choices) ? obj.choices[0] : null;
      if (choice?.finish_reason) sawFinish = true;
    } catch {}
  }
  // Require a finish_reason (or explicit error); [DONE] alone is not enough.
  return sawFinish || sawError;
}

function hasMessagesTerminalSse(sseText) {
  const events = parseSseEvents(sseText);
  return events.some((ev) => {
    const raw = String(ev.data ?? '').trim();
    if (!raw) return false;
    try {
      const obj = JSON.parse(raw);
      const type = String(obj?.type || ev.event || '');
      return type === 'message_stop' || type === 'error' || (type === 'message_delta' && obj?.delta?.stop_reason);
    } catch { return false; }
  });
}

function hasGoogleTerminalSse(sseText) {
  const events = parseSseEvents(sseText);
  return events.some((ev) => {
    const raw = String(ev.data ?? '').trim();
    if (!raw) return false;
    try {
      const obj = JSON.parse(raw);
      const cand = Array.isArray(obj?.candidates) ? obj.candidates[0] : null;
      return Boolean(cand && cand.finishReason);
    } catch { return false; }
  });
}

function sourceSseIsTerminal(protocol, sseText) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'chat') return hasChatTerminalSse(sseText);
  if (p === 'responses') return hasResponsesTerminalSse(sseText);
  if (p === 'messages') return hasMessagesTerminalSse(sseText);
  if (p === 'google') return hasGoogleTerminalSse(sseText);
  return true; // unknown: don't over-block
}
async function translateBufferedSSE(collectedText, targetProtocol, hostProtocol = 'responses') {
  const p = normalizeTargetProtocol(targetProtocol);
  const bridge = loadBridge();
  const parse = pickParser(bridge, p);
  const emit = pickEmitter(bridge, hostProtocol);
  if (!parse) throw makeError(`llm-bridge: no stream parser for protocol '${p}'`, 'LLM_BRIDGE_UNSUPPORTED_PROTOCOL');
  if (!emit) throw makeError(`llm-bridge: no stream emitter for host '${hostProtocol}'`, 'LLM_BRIDGE_UNSUPPORTED_PROTOCOL');

  const sourceText = String(collectedText ?? '');
  if (!sourceText.trim()) {
    throw makeError('llm-bridge: stream translation produced empty output', 'LLM_BRIDGE_EMPTY_STREAM');
  }
  // Reject non-terminal source to avoid fabricating a "completed" translation.
  if (!sourceSseIsTerminal(p, sourceText)) {
    throw makeError('llm-bridge: upstream SSE missing terminal event', 'LLM_BRIDGE_INCOMPLETE_STREAM');
  }

  // If the source is already in the host's protocol, no conversion needed.
  if ((p === 'chat' && hostProtocol === 'chat') || (p === 'responses' && hostProtocol === 'responses')) {
    return sourceText;
  }

  const sourceStream = webStreamFromString(sourceText);
  const universal = parse(sourceStream);
  const outStream = emit(universal);
  const out = await readWebStreamToString(outStream);
  if (!String(out).trim()) {
    throw makeError('llm-bridge: stream translation produced empty output', 'LLM_BRIDGE_EMPTY_STREAM');
  }
  // Terminality guard: never surface a truncated/unterminated translation as success.
  if (hostProtocol === 'chat') {
    if (!hasChatTerminalSse(out)) {
      throw makeError('llm-bridge: translated chat SSE missing terminal finish_reason', 'LLM_BRIDGE_INCOMPLETE_STREAM');
    }
  } else {
    if (!hasResponsesTerminalSse(out)) {
      throw makeError('llm-bridge: translated SSE missing terminal response event', 'LLM_BRIDGE_INCOMPLETE_STREAM');
    }
  }
  return out;
}

function responsesJsonToChatJson(resp) {
  const r = resp && typeof resp === 'object' ? resp : {};
  assertResponsesJsonTerminalSuccess(r);
  const out = Array.isArray(r.output) ? r.output : [];
  let text = '';
  let refusal = '';
  const toolCalls = [];
  for (const item of out) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'message') {
      const content = Array.isArray(item.content) ? item.content : [];
      for (const part of content) {
        if (!part || typeof part !== 'object') continue;
        if ((part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') {
          text += part.text;
        } else if (part.type === 'refusal') {
          const refText = typeof part.refusal === 'string' ? part.refusal : (typeof part.text === 'string' ? part.text : '');
          if (!refText) {
            throw makeError('llm-bridge: responses refusal part missing text; refusing lossy conversion', 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
          }
          refusal += refText;
        } else {
          throw makeError(`llm-bridge: unsupported responses content part '${String(part.type ?? '')}' for chat JSON fallback`, 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
        }
      }
    } else if (item.type === 'function_call') {
      toolCalls.push({
        id: item.call_id || item.id || '',
        type: 'function',
        function: { name: item.name || '', arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {}) },
      });
    } else {
      throw makeError(`llm-bridge: unsupported responses output item '${String(item.type ?? '')}' for chat JSON fallback`, 'LLM_BRIDGE_UNSUPPORTED_RESPONSE');
    }
  }
  const message = { role: 'assistant', content: text || null };
  if (refusal) message.refusal = refusal;
  if (toolCalls.length) message.tool_calls = toolCalls;
  const usage = r.usage ? {
    prompt_tokens: r.usage.input_tokens ?? r.usage.prompt_tokens ?? 0,
    completion_tokens: r.usage.output_tokens ?? r.usage.completion_tokens ?? 0,
    total_tokens: r.usage.total_tokens ?? ((r.usage.input_tokens ?? 0) + (r.usage.output_tokens ?? 0)),
  } : undefined;
  const result = {
    id: r.id || '',
    object: 'chat.completion',
    created: r.created_at || 0,
    model: r.model || '',
    choices: [{ index: 0, message, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }],
  };
  if (usage) result.usage = usage;
  return result;
}

async function translateBufferedJSONResponse(collectedText, targetProtocol, hostProtocol = 'responses') {
  let json;
  try {
    json = JSON.parse(String(collectedText ?? ''));
  } catch {
    throw makeError('llm-bridge: upstream JSON response is not valid JSON', 'LLM_BRIDGE_INVALID_RESPONSE');
  }
  const p = normalizeTargetProtocol(targetProtocol);
  // No-op when already in the host's protocol.
  if ((p === 'chat' && hostProtocol === 'chat') || (p === 'responses' && hostProtocol === 'responses')) {
    return json;
  }
  // Direct path for responses->chat (synthetic SSE roundtrip is lossy for this case).
  if (p === 'responses' && hostProtocol === 'chat') {
    return responsesJsonToChatJson(json);
  }
  const syntheticSse = synthesizeUpstreamSSE(p, json);
  const translatedSse = await translateBufferedSSE(syntheticSse, p, hostProtocol);
  if (hostProtocol === 'chat') {
    return reconstructChatJsonFromSse(translatedSse);
  }
  return reconstructResponsesJsonFromSse(translatedSse);
}

function isBridgeConverter(converter) {
  return Boolean(converter && converter.__llmBridge === true);
}

function makeBridgeConverter(targetProtocol, hostProtocol = 'responses') {
  return { __llmBridge: true, targetProtocol: normalizeTargetProtocol(targetProtocol), hostProtocol };
}

module.exports = {
  bridgeProvider,
  canTranslateTarget,
  isBridgeConverter,
  makeBridgeConverter,
  normalizeTargetProtocol,
  sourceShape,
  translateRequest,
  translateResponse,
  translateBufferedSSE,
  translateBufferedJSONResponse,
};
