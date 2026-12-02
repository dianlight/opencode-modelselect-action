'use strict';

/**
 * Rosetta-ai translation boundary for auto-rosetta.
 *
 * OpenCode-facing protocol is OpenAI Responses. Upstream target protocol may be
 * chat, messages, google, or responses. Translation is only applied for
 * auto-rosetta; other virtual models keep existing transport behavior.
 */

const CONVERTERS = {
  chat: () => require('@zenmux/rosetta-ai').ResponsesToChatCompletionConverter,
  messages: () => require('@zenmux/rosetta-ai').ResponsesToMessagesConverter,
  google: () => require('@zenmux/rosetta-ai').ResponsesToGeminiConverter,
};

// Gemini SDK config keys that belong at the REST request top level.
// Everything else from config goes into generationConfig.
const GEMINI_TOP_LEVEL_CONFIG = new Set([
  'systemInstruction',
  'safetySettings',
  'tools',
  'toolConfig',
  'labels',
  'cachedContent',
  'serviceTier',
  'continuationToken',
  'store',
]);

// Rosetta silently turns an unrecognized Responses content part into an empty
// text part. That would drop required user content (or a tool result) without
// anyone noticing, so each target gets an explicit allowlist: a part outside
// it must fail translation rather than disappear. Verified against
// @zenmux/rosetta-ai 1.0.44 convertRequest for text/image/audio/file/tool
// inputs. Hosted (non-function) tools are a separate known limitation: chat
// and messages map them, google drops them (see plugin/README.md).
const SUPPORTED_CONTENT_PARTS = {
  chat: new Set(['input_text', 'output_text', 'input_image', 'input_audio', 'input_file']),
  messages: new Set(['input_text', 'output_text', 'input_image']),
  google: new Set(['input_text', 'output_text', 'input_image']),
};

/**
 * Reject content the target converter cannot represent. Throws with
 * ROSETTA_UNSUPPORTED_FEATURE so the proxy can fail over to another candidate
 * or return an explicit terminal error — never a silently truncated prompt.
 */
function validateTranslateRequest(protocol, responsesRequest) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses') return;
  const supported = SUPPORTED_CONTENT_PARTS[p];
  if (!supported) return; // createConverter() reports unsupported protocols
  const rawInput = responsesRequest?.input;
  const input = Array.isArray(rawInput) ? rawInput : (rawInput != null ? [rawInput] : []);
  const unsupported = new Set();
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const content = Array.isArray(item.content) ? item.content : [];
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const type = String(part.type ?? '').trim();
      if (type && !supported.has(type)) unsupported.add(type);
    }
  }
  if (unsupported.size) {
    const err = new Error(
      `rosetta: cannot represent content part(s) [${[...unsupported].join(', ')}] for target '${p}'`,
    );
    err.code = 'ROSETTA_UNSUPPORTED_FEATURE';
    throw err;
  }
}

function normalizeTargetProtocol(protocol) {
  const p = String(protocol ?? '').trim().toLowerCase();
  if (!p || p === 'responses') return 'responses';
  if (p === 'chat' || p === 'chat-completions' || p === 'openai-compatible') return 'chat';
  if (p === 'messages' || p === 'anthropic') return 'messages';
  if (p === 'google' || p === 'gemini') return 'google';
  return p;
}

function supportedTargetProtocols() {
  return ['chat', 'messages', 'google', 'responses'];
}

function canTranslateTarget(protocol) {
  const p = normalizeTargetProtocol(protocol);
  return p === 'responses' || Object.prototype.hasOwnProperty.call(CONVERTERS, p);
}

function createConverter(protocol) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses') return null;
  const Ctor = CONVERTERS[p];
  if (!Ctor) return null;
  const Klass = Ctor();
  return new Klass();
}

/**
 * Map @google/genai GenerateContentParameters (SDK shape produced by rosetta)
 * to a Google REST generateContent request body. The model goes in the URL,
 * not the body. Config is split into top-level fields and generationConfig.
 */
function geminiSdkToRest(params) {
  const src = params && typeof params === 'object' ? params : {};
  const out = {};
  if (src.contents !== undefined) out.contents = src.contents;
  const config = src.config && typeof src.config === 'object' ? src.config : null;
  if (config) {
    const generationConfig = {};
    for (const [k, v] of Object.entries(config)) {
      if (v === undefined) continue;
      if (GEMINI_TOP_LEVEL_CONFIG.has(k)) out[k] = v;
      else generationConfig[k] = v;
    }
    if (Object.keys(generationConfig).length > 0) out.generationConfig = generationConfig;
  }
  return out;
}

/** Upstream HTTP path (after the /v1 prefix strip used by proxy) for target protocol. */
function targetUpstreamPath(protocol, { model, stream } = {}) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses') return '/responses';
  if (p === 'chat') return '/chat/completions';
  if (p === 'messages') return '/messages';
  if (p === 'google') {
    const m = encodeURIComponent(String(model ?? '').trim());
    const method = stream ? 'streamGenerateContent' : 'generateContent';
    const suffix = stream ? '?alt=sse' : '';
    return `/v1beta/models/${m}:${method}${suffix}`;
  }
  return '/responses';
}

function translateRequest(protocol, responsesRequest) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses') return { protocol: p, request: responsesRequest, converter: null, stream: Boolean(responsesRequest?.stream) };
  // The Responses `input` may be absent (instructions-only system turns,
  // `previous_response_id` continuations) or a plain string. Our validator
  // tolerates that, but the rosetta converters iterate `input` directly and
  // throw a bare TypeError on undefined (messages target). Normalize here so
  // every target sees the canonical array shape.
  let request = responsesRequest;
  if (request && typeof request === 'object' && !Array.isArray(request.input)) {
    request = { ...request };
    if (request.input == null) request.input = [];
  }
  validateTranslateRequest(p, request);
  const converter = createConverter(p);
  if (!converter) {
    const err = new Error(`rosetta: unsupported target protocol '${String(protocol)}'`);
    err.code = 'ROSETTA_UNSUPPORTED_PROTOCOL';
    throw err;
  }
  const raw = converter.convertRequest(request);
  const stream = Boolean(request?.stream);
  let translated = raw;
  if (p === 'google') {
    translated = geminiSdkToRest(raw);
  }
  return { protocol: p, request: translated, converter, stream };
}

function translateResponse(protocol, converter, upstreamResponse) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses' || !converter) return upstreamResponse;
  return converter.convertResponse(upstreamResponse);
}

function translateStream(protocol, converter, upstreamStream) {
  const p = normalizeTargetProtocol(protocol);
  if (p === 'responses' || !converter) return upstreamStream;
  return converter.convertStream(upstreamStream);
}

/** Serialize an OpenAI Responses stream event to SSE wire format. */
function serializeResponsesEvent(event) {
  if (!event || typeof event !== 'object') return '';
  const type = String(event.type ?? '');
  return `event: ${type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Parse an SSE text buffer into events. Returns { events, rest }.
 * Each event: { event, data, id } where data is the raw data string (may be multi-line joined by \n).
 */
function parseSSE(buffer) {
  const events = [];
  let rest = String(buffer ?? '');
  let idx;
  while ((idx = rest.indexOf('\n\n')) !== -1) {
    const block = rest.slice(0, idx);
    rest = rest.slice(idx + 2);
    if (!block.trim()) continue;
    let event = '';
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
      // ignore id:, retry:, comments
    }
    events.push({ event, data: dataLines.join('\n') });
  }
  return { events, rest };
}

/**
 * Parse upstream SSE into protocol-native objects for rosetta convertStream.
 * For chat: JSON objects from data lines, [DONE] ignored.
 * For messages: {type: event, ...JSON(data)} or data object as-is (Anthropic SSE).
 * For google: JSON objects from data lines.
 */
function parseUpstreamSSEEvent(protocol, sseEvent) {
  const p = normalizeTargetProtocol(protocol);
  const data = String(sseEvent?.data ?? '').trim();
  if (!data || data === '[DONE]') return null;
  let obj;
  try {
    obj = JSON.parse(data);
  } catch {
    return null;
  }
  if (p === 'messages') {
    // Anthropic SSE: event field is the type, data is the payload. Rosetta expects RawMessageStreamEvent with type.
    if (sseEvent.event && !obj.type) obj.type = sseEvent.event;
    return obj;
  }
  return obj;
}

module.exports = {
  normalizeTargetProtocol,
  supportedTargetProtocols,
  canTranslateTarget,
  createConverter,
  validateTranslateRequest,
  translateRequest,
  translateResponse,
  translateStream,
  targetUpstreamPath,
  geminiSdkToRest,
  serializeResponsesEvent,
  parseSSE,
  parseUpstreamSSEEvent,
};
