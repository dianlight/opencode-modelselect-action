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

// The host can dispatch aux/warming calls on the chat wire path even for a
// Responses-facing virtual model, so the body the proxy receives is not
// always Responses shaped. Translating an already-chat body as Responses
// drops its `messages` prompt and produces an empty upstream request (the
// provider then answers `Input required: specify "prompt" or "messages"`).
// When the source already carries the prompt in `messages`, translate from
// that shape instead of from Responses.
const CHAT_SOURCE_CONVERTERS = {
  responses: () => require('@zenmux/rosetta-ai').ChatCompletionToResponsesConverter,
  messages: () => require('@zenmux/rosetta-ai').ChatCompletionToMessagesConverter,
  google: () => require('@zenmux/rosetta-ai').ChatCompletionToGeminiConverter,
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
// text part, drops whole input items it does not know, and silently drops
// tool definitions it cannot map. That would lose required user content, a
// tool result, a reasoning item, or a hosted tool without anyone noticing, so
// each target gets an explicit allowlist over the WHOLE request document: a
// feature outside it must fail translation rather than disappear. The
// item/tool/tool_choice cells below are verified against
// @zenmux/rosetta-ai 1.0.44 convertRequest (Responses->chat/messages/google
// and Chat->responses/messages/google); the Responses-source content-part
// allowlists are the pre-existing conservative sets (input_file on
// messages/google and input_audio on google are stricter than the library).
//
// Capability matrix (non-responses targets; `responses` passthrough from a
// Responses body is never validated because nothing is translated):
//
//   feature                         chat      messages  google    responses*
//   content parts (Responses src)   allowlist below per target (unchanged)
//   content parts (chat src)        text, image_url, input_audio, file
//                                   messages/responses: text, image_url, file
//                                   google: text, image_url, input_audio, file
//   message items                   yes       yes       yes       yes
//   function_call[_output] items    yes       yes       yes       yes (chat src: function tool_calls/tool msgs)
//   reasoning summary text          yes       NO        NO        NO (chat src reasoning_content/reasoning)
//   reasoning content (reasoning_   NO        NO        NO        NO (any non-empty reasoning_text
//     text parts)                                                     part; every converter drops it)
//   reasoning encrypted_content     NO        NO        envelope  NO
//   reasoning empty (no text)       inert everywhere (nothing to lose)
//   custom_tool_call[_output]     NO        NO        NO        (chat src tool_calls custom: yes)
//   item_reference / hosted-call    NO        NO        NO        NO
//     items (web_search_call,
//     file_search_call, mcp_call,
//     computer_call, ...), any
//     other unknown item type
//   tool def: function              yes       yes       yes       yes
//   tool def: custom                yes       NO        NO        yes (chat src defs; see below)
//   tool def: web_search(_preview)  yes       yes       NO        NO (chat src defs; see below)
//   tool def: any other hosted /    NO        NO        NO        NO
//     unknown type (file_search,
//     code_interpreter, mcp, ...)
//   tool_choice {type:function}     yes       yes       yes       yes
//   tool_choice {type:allowed_tools} yes       NO        NO        yes (messages/google coerce to auto;
//                                                                       nested types also checked as defs)
//   tool_choice forced hosted/      NO        NO        NO        NO
//     unknown object type
//   web_search_options (chat src)   yes       yes       NO        yes
//
// * `responses` as a target only arises from a chat-shaped source (a Responses
//   source passes through unvalidated). The Chat->Responses converter reads
//   `function` and `custom` tool definitions (and custom tool_choice) and
//   drops/throws on the rest, while Chat->messages/google only read function
//   definitions, so a chat source accepts function (+custom for responses)
//   definitions only; a chat->chat passthrough uses the chat column.
//   Encrypted reasoning is allowed for google ONLY in the library's own
//   Gemini thought-signature envelope (`rosetta:gemini:signatures:v1:…`):
//   the google converter unpacks it back onto thoughtSignature parts (that
//   envelope is what the proxy itself produces when translating Gemini
//   responses, so multi-turn/function-call conversations on Gemini must
//   round-trip), while any other opaque encrypted_content is silently
//   ignored there and rejected, as it is for every other translated target.
//   Likewise google accepts NO hosted tool definitions: the library maps a
//   bare web_search onto an empty googleSearch and drops every other hosted
//   definition, which is exactly the silent degradation P9 rejects so the
//   proxy can fail over to a protocol that represents the request.
const SUPPORTED_CONTENT_PARTS = {
  chat: new Set(['input_text', 'output_text', 'input_image', 'input_audio', 'input_file']),
  messages: new Set(['input_text', 'output_text', 'input_image']),
  google: new Set(['input_text', 'output_text', 'input_image']),
};

const SUPPORTED_CHAT_CONTENT_PARTS = {
  chat: new Set(['text', 'image_url', 'input_audio', 'file']),
  messages: new Set(['text', 'image_url', 'file']),
  google: new Set(['text', 'image_url', 'input_audio', 'file']),
  responses: new Set(['text', 'image_url', 'file']),
};

const SUPPORTED_TOOL_TYPES = {
  chat: new Set(['function', 'custom', 'web_search', 'web_search_preview']),
  messages: new Set(['function', 'web_search', 'web_search_preview']),
  google: new Set(['function']),
  // Only reachable as a chat-source target (Responses sources pass through).
  responses: new Set(['function', 'custom']),
};

// The Responses->Gemini converter packs Gemini thought signatures into a
// reasoning item's encrypted_content under this prefix and unpacks exactly
// this envelope on the way back in; any other encrypted_content is ignored.
const GEMINI_SIGNATURE_PREFIX = 'rosetta:gemini:signatures:v1:';

// A plain-object view of the matrix above, for callers/tests that need it.
const ROSETTA_CAPABILITY_MATRIX = {
  contentParts: Object.fromEntries(Object.entries(SUPPORTED_CONTENT_PARTS).map(([k, v]) => [k, [...v]])),
  chatContentParts: Object.fromEntries(Object.entries(SUPPORTED_CHAT_CONTENT_PARTS).map(([k, v]) => [k, [...v]])),
  toolTypes: Object.fromEntries(Object.entries(SUPPORTED_TOOL_TYPES).map(([k, v]) => [k, [...v]])),
  reasoning: {
    summaryText: { chat: true, messages: false, google: false, responses: false },
    encryptedContent: { chat: false, messages: false, google: true, responses: false }, // google: envelope-prefix only
  },
};

function throwUnsupported(p, { content = new Set(), items = new Set(), tools = new Set(), toolChoice = new Set() } = {}) {
  if (!content.size && !items.size && !tools.size && !toolChoice.size) return;
  const descriptions = [];
  if (content.size) descriptions.push(`content part(s) [${[...content].join(', ')}]`);
  if (items.size) descriptions.push(`input item(s) [${[...items].join(', ')}]`);
  if (tools.size) descriptions.push(`tool definition(s) [${[...tools].join(', ')}]`);
  if (toolChoice.size) descriptions.push(`tool_choice(s) [${[...toolChoice].join(', ')}]`);
  const err = new Error(
    `rosetta: cannot represent ${descriptions.join(', ')} for target '${p}'`,
  );
  err.code = 'ROSETTA_UNSUPPORTED_FEATURE';
  throw err;
}

function toolDefinitionType(tool) {
  if (!tool || typeof tool !== 'object') return '';
  const type = String(tool.type ?? '').trim();
  if (type) return type;
  return tool.function && typeof tool.function === 'object' ? 'function' : '';
}

function toolTypeAllowed(p, effectiveType, fromChatSource) {
  // Chat-source converters read function definitions only, except
  // Chat->Responses which also preserves custom definitions (and custom
  // tool_choice). Hosted/other entries are dropped by Chat->responses/google
  // and crash Chat->messages. Reject them explicitly instead.
  if (fromChatSource && p !== 'chat') {
    return effectiveType === 'function' || (p === 'responses' && effectiveType === 'custom');
  }
  return SUPPORTED_TOOL_TYPES[p]?.has(effectiveType) ?? false;
}

function validateToolDefinitions(p, request, unsupportedTools, unsupportedToolChoice, fromChatSource) {
  const tools = Array.isArray(request?.tools) ? request.tools : [];
  for (const tool of tools) {
    const effective = toolDefinitionType(tool);
    if (!effective) unsupportedTools.add('(missing tool type)');
    else if (!toolTypeAllowed(p, effective, fromChatSource)) unsupportedTools.add(effective);
  }
  // Chat bodies carry hosted search as a top-level web_search_options field;
  // the messages/responses converters map it, the google converters degrade
  // it to an empty googleSearch — reject for google like other hosted defs.
  if (fromChatSource && request?.web_search_options != null && p === 'google') {
    unsupportedTools.add('web_search');
  }
  const tc = request?.tool_choice;
  if (!tc || typeof tc !== 'object') return;
  const tcType = String(tc.type ?? '').trim();
  if (!tcType || tcType === 'function') return;
  if (tcType === 'allowed_tools') {
    // The messages/google converters ignore the allowed set and coerce the
    // choice to 'auto'; only chat (and Chat->Responses) preserve it. Checking
    // the nested definitions is not enough — the choice itself is lost.
    if (p === 'messages' || p === 'google') {
      unsupportedToolChoice.add('allowed_tools');
      return;
    }
    const nested = Array.isArray(tc.tools) ? tc.tools : (Array.isArray(tc.allowed_tools?.tools) ? tc.allowed_tools.tools : []);
    for (const tool of nested) {
      const effective = toolDefinitionType(tool);
      if (!effective) unsupportedToolChoice.add('(missing tool type)');
      else if (!toolTypeAllowed(p, effective, fromChatSource)) unsupportedToolChoice.add(effective);
    }
    return;
  }
  if (tcType === 'custom' && toolTypeAllowed(p, 'custom', fromChatSource)) return;
  // A forced hosted/unknown choice is coerced to 'auto' by every converter:
  // the forcing semantics would silently vanish, so reject it outright.
  unsupportedToolChoice.add(tcType);
}

function collectUnsupportedContent(content, supported, unsupported) {
  if (!Array.isArray(content)) return;
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const type = String(part.type ?? '').trim();
    if (type && !supported.has(type)) unsupported.add(type);
  }
}

/** Any non-blank text in a part list (bare strings or { text } objects). */
function partsHaveText(parts) {
  if (!Array.isArray(parts)) return false;
  return parts.some((part) =>
    typeof part === 'string'
      ? part.trim() !== ''
      : part && typeof part === 'object' && typeof part.text === 'string' && part.text.trim() !== '');
}

function validateResponsesSource(p, request, unsupported) {
  const supported = SUPPORTED_CONTENT_PARTS[p];
  const rawInput = request?.input;
  const input = Array.isArray(rawInput) ? rawInput : (rawInput != null ? [rawInput] : []);
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const itemType = String(item.type ?? '').trim();
    if (itemType === 'reasoning') {
      const encrypted = typeof item.encrypted_content === 'string' && item.encrypted_content.trim() !== '';
      const summary = Array.isArray(item.summary) ? item.summary : [];
      const hasSummaryText = partsHaveText(summary);
      // Raw reasoning content (reasoning_text parts) is dropped by every
      // converter, including chat — validate it here rather than skipping
      // the whole item via `continue` below.
      const content = Array.isArray(item.content) ? item.content : [];
      const hasContentText = partsHaveText(content);
      if (hasContentText) unsupported.items.add('reasoning:content');
      // Encrypted reasoning is opaque carried state. The google converter
      // round-trips its own Gemini thought-signature envelope (produced by
      // this proxy when translating Gemini responses), so that envelope —
      // and only that envelope — is representable on google; every other
      // encrypted_content is silently ignored there and dropped elsewhere.
      // A summary only survives (as reasoning_content) on chat.
      const geminiEnvelope = encrypted && item.encrypted_content.startsWith(GEMINI_SIGNATURE_PREFIX);
      if (encrypted && !(p === 'google' && geminiEnvelope)) unsupported.items.add('reasoning:encrypted_content');
      if (hasSummaryText && p !== 'chat') unsupported.items.add('reasoning:summary');
      continue;
    }
    if (itemType && itemType !== 'message' && itemType !== 'function_call' && itemType !== 'function_call_output') {
      unsupported.items.add(itemType);
    }
    collectUnsupportedContent(item.content, supported, unsupported.content);
    if (itemType === 'function_call_output') {
      collectUnsupportedContent(item.output, supported, unsupported.content);
    }
  }
  validateToolDefinitions(p, request, unsupported.tools, unsupported.toolChoice, false);
}

function validateChatSource(p, request, unsupported) {
  const supported = SUPPORTED_CHAT_CONTENT_PARTS[p];
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    for (const field of ['reasoning_content', 'reasoning']) {
      const value = message[field];
      // A chat passthrough keeps these fields verbatim; every converter drops
      // them, so they must fail over instead of vanishing silently.
      if (p !== 'chat' && typeof value === 'string' && value.trim() !== '') {
        unsupported.items.add(`reasoning:${field}`);
      }
    }
    collectUnsupportedContent(message.content, supported, unsupported.content);
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!call || typeof call !== 'object') continue;
        const callType = String(call.type ?? '').trim() || (call.function ? 'function' : '');
        if (callType === 'function') continue;
        if (callType === 'custom' && (p === 'responses' || p === 'messages')) continue;
        unsupported.items.add(callType ? `tool_call:${callType}` : 'tool_call:(missing type)');
      }
    }
  }
  validateToolDefinitions(p, request, unsupported.tools, unsupported.toolChoice, true);
}

/**
 * Reject request features the target converter cannot represent: content
 * parts, input items (reasoning, hosted call items, ...), tool definitions,
 * and forced tool choices — for Responses-shaped AND chat-shaped sources.
 * Throws with ROSETTA_UNSUPPORTED_FEATURE so the proxy can fail over to
 * another candidate or return an explicit terminal error — never a silently
 * truncated prompt.
 */
function validateTranslateRequest(protocol, request) {
  const p = normalizeTargetProtocol(protocol);
  const fromChatSource = sourceShape(request) === 'chat';
  // Responses -> responses is a passthrough: nothing is translated, so
  // nothing can be silently dropped. A chat-shaped source targeting
  // `responses` IS translated (Chat->Responses) and must be validated.
  if (!fromChatSource && p === 'responses') return;
  const known = p === 'chat' || p === 'messages' || p === 'google' || p === 'responses';
  if (!known) return; // createConverter()/CHAT_SOURCE_CONVERTERS report unsupported protocols
  if (fromChatSource && !SUPPORTED_CHAT_CONTENT_PARTS[p]) return;
  if (!fromChatSource && !SUPPORTED_CONTENT_PARTS[p]) return;
  const unsupported = {
    content: new Set(),
    items: new Set(),
    tools: new Set(),
    toolChoice: new Set(),
  };
  if (fromChatSource) validateChatSource(p, request, unsupported);
  else validateResponsesSource(p, request, unsupported);
  throwUnsupported(p, unsupported);
}

/**
 * The shape the incoming body actually has. OpenCode normally sends
 * Responses, but aux/warming traffic can arrive on the chat wire path with a
 * chat body. Google-shaped sources are not translated (the virtual model is
 * always Responses-facing); they would be forwarded as-is by the proxy.
 */
function sourceShape(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'responses';
  if (Array.isArray(body.messages)) return 'chat';
  return 'responses';
}

function conversationOf(protocol, request) {
  if (protocol === 'chat' || protocol === 'messages') {
    return Array.isArray(request?.messages) ? request.messages : [];
  }
  if (protocol === 'google') return Array.isArray(request?.contents) ? request.contents : [];
  return null;
}

function systemTextOf(protocol, request) {
  if (protocol === 'messages') return typeof request?.system === 'string' ? request.system : '';
  if (protocol === 'google') {
    const parts = request?.systemInstruction?.parts ?? request?.config?.systemInstruction?.parts;
    return Array.isArray(parts) ? parts.map((part) => part?.text ?? '').join('') : '';
  }
  return '';
}

/**
 * Never dispatch an empty conversation: when the only prompt text is the
 * system/instructions field, carry it into `messages`/`contents` as a user
 * message. The request stays valid and the prompt is not lost.
 */
function carryPromptIntoMessages(protocol, request) {
  const messages = conversationOf(protocol, request);
  if (messages === null || messages.length > 0) return request;
  const text = systemTextOf(protocol, request);
  if (!text) return request;
  const next = { ...request };
  if (protocol === 'messages') next.messages = [{ role: 'user', content: [{ type: 'text', text }] }];
  else if (protocol === 'google') next.contents = [{ role: 'user', parts: [{ text }] }];
  return next;
}

/**
 * Refuse to dispatch a request whose conversation is still empty after the
 * carry above. An empty `messages`/`contents` array is never a usable
 * completion request: the upstream answers with a cryptic 400 (or worse, an
 * empty success). The prompt must be preserved by translation, not lost and
 * retried elsewhere.
 */
function assertPromptPreserved(protocol, request) {
  const messages = conversationOf(protocol, request);
  if (messages === null) return;
  if (messages.length > 0) return;
  const err = new Error(
    `rosetta: translation produced an empty '${protocol}' request (no prompt/messages)`,
  );
  err.code = 'ROSETTA_EMPTY_REQUEST';
  throw err;
}

function normalizeTargetProtocol(protocol) {
  const p = String(protocol ?? '').trim().toLowerCase();
  if (!p || p === 'responses') return 'responses';
  if (p === 'chat' || p === 'chat-completions' || p === 'openai-compatible') return 'chat';
  if (p === 'messages' || p === 'anthropic') return 'messages';
  if (p === 'google' || p === 'gemini') return 'google';
  // Known non-translatable wire contracts: they keep their own name so
  // callers can tell them apart from an unknown token.
  if (p === 'decisions' || p === 'systemone' || p === 'custom') return p;
  return p;
}

// Protocols that are passthrough-only: the proxy forwards the request to
// their native route unchanged instead of translating it.
const PASSTHROUGH_PROTOCOLS = new Set(['decisions', 'systemone', 'custom']);

function supportedTargetProtocols() {
  return ['chat', 'messages', 'google', 'responses'];
}

function canTranslateTarget(protocol) {
  const p = normalizeTargetProtocol(protocol);
  if (PASSTHROUGH_PROTOCOLS.has(p)) return false;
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
 * Response-direction converter for a caller that speaks OpenAI Chat (the host
 * dispatched on the chat wire path, e.g. aux/warming traffic). The upstream
 * stream/body of `protocol` is turned back into chat completions so the host's
 * chat decoder still sees its finish_reason. `null` when the upstream is
 * already chat (nothing to convert) or the protocol is unknown.
 */
function chatResponseConverter(protocol) {
  const p = normalizeTargetProtocol(protocol);
  const ChatSource = CHAT_SOURCE_CONVERTERS[p];
  if (!ChatSource) return null;
  return new (ChatSource())();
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
  // Passthrough-only protocols have no composed path: null tells the proxy to
  // forward the incoming path unchanged.
  if (PASSTHROUGH_PROTOCOLS.has(p)) return null;
  if (p === 'google') {
    const m = encodeURIComponent(String(model ?? '').trim());
    const method = stream ? 'streamGenerateContent' : 'generateContent';
    const suffix = stream ? '?alt=sse' : '';
    return `/v1beta/models/${m}:${method}${suffix}`;
  }
  return '/responses';
}

function translateRequest(protocol, sourceRequest) {
  const p = normalizeTargetProtocol(protocol);
  const shape = sourceShape(sourceRequest);
  if (shape === 'chat') {
    // The source already carries its prompt in `messages`: never translate it
    // as Responses (that would drop the prompt and send an empty request).
    // Chat-shaped bodies get the same whole-document validation as Responses
    // bodies (content parts, tool_calls, reasoning fields, tool definitions)
    // instead of bypassing it straight into a converter that drops them.
    validateTranslateRequest(p, sourceRequest);
    const chat = sourceRequest;
    const stream = Boolean(chat.stream);
    if (p === 'chat') {
      assertPromptPreserved(p, chat);
      return { protocol: p, request: chat, converter: createConverter(p), stream };
    }
    const ChatSource = CHAT_SOURCE_CONVERTERS[p];
    if (!ChatSource) {
      const err = new Error(`rosetta: unsupported target protocol '${String(protocol)}'`);
      err.code = 'ROSETTA_UNSUPPORTED_PROTOCOL';
      throw err;
    }
    let translated = new (ChatSource())().convertRequest(chat);
    if (p === 'google') translated = geminiSdkToRest(translated);
    translated = carryPromptIntoMessages(p, translated);
    assertPromptPreserved(p, translated);
    // `converter` is the response direction (upstream -> Responses).
    return { protocol: p, request: translated, converter: createConverter(p), stream };
  }
  if (p === 'responses') return { protocol: p, request: sourceRequest, converter: null, stream: Boolean(sourceRequest?.stream) };
  // The Responses `input` may be absent (instructions-only system turns,
  // `previous_response_id` continuations) or a plain string. Our validator
  // tolerates that, but the rosetta converters iterate `input` directly and
  // throw a bare TypeError on undefined (messages target). Normalize here so
  // every target sees the canonical array shape.
  let request = sourceRequest;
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
  translated = carryPromptIntoMessages(p, translated);
  assertPromptPreserved(p, translated);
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
 * A Responses-shaped error event. Used when a translated stream cannot finish
 * (upstream died mid-stream, converter threw): the client must see a failure,
 * never a silently truncated 200 that looks like an empty answer.
 */
function responsesErrorEvent(message, code = 'modelselect_proxy_error') {
  return {
    type: 'error',
    error: {
      type: 'server_error',
      code: String(code || 'modelselect_proxy_error'),
      message: String(message || 'modelselect proxy error'),
    },
  };
}

// Upper bound on the un-delimited tail parseSSE will hold in `rest`. The
// proxy accumulates chunks into one buffer between calls, so a peer that
// never sends a blank-line terminator would otherwise grow memory without
// limit; past the cap the parse fails explicitly (ROSETTA_SSE_BUFFER_OVERFLOW)
// and the proxy's stream-error path reports it instead of hanging/OOMing.
const MAX_SSE_BUFFER_LENGTH = 1024 * 1024;
const SSE_BUFFER_LIMIT = MAX_SSE_BUFFER_LENGTH;

// SSE blocks end at a blank line, and upstreams mix line endings: a block may
// be terminated by CRLFCRLF, LFLF, CRCR, or the mixed forms that appear when
// a CRLF terminator straddles a chunk boundary or the proxy appends its
// '\n\n' flush to a CRLF-terminated tail. Split on all of them; a partial
// terminator at the buffer tail simply stays in `rest` until more arrives.
const SSE_BLOCK_DELIMITER = /\r\n\r\n|\r\n\n|\n\r\n|\r\r|\n\n/;

/**
 * Parse an SSE text buffer into events. Returns { events, rest }.
 * Each event: { event, data, id } where data is the raw data string (may be multi-line joined by \n).
 * `maxBufferLength` (number, or an options object with that/`maxLength` key)
 * bounds the un-delimited tail left in `rest`; exceeding it throws with
 * ROSETTA_SSE_BUFFER_OVERFLOW.
 */
function parseSSE(buffer, maxBufferLength) {
  const limit = typeof maxBufferLength === 'number'
    ? maxBufferLength
    : (maxBufferLength?.maxBufferLength ?? maxBufferLength?.maxLength ?? MAX_SSE_BUFFER_LENGTH);
  const events = [];
  let rest = String(buffer ?? '');
  let match;
  while ((match = SSE_BLOCK_DELIMITER.exec(rest)) !== null) {
    const block = rest.slice(0, match.index);
    rest = rest.slice(match.index + match[0].length);
    if (!block.trim()) continue;
    let event = '';
    const dataLines = [];
    for (const line of block.split(/\r\n|\r|\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
      // ignore id:, retry:, comments
    }
    events.push({ event, data: dataLines.join('\n') });
  }
  if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 && rest.length > limit) {
    const err = new Error(
      `rosetta: SSE buffer exceeds ${limit} chars without a block delimiter (unterminated event)`,
    );
    err.code = 'ROSETTA_SSE_BUFFER_OVERFLOW';
    throw err;
  }
  return { events, rest };
}

function invalidSseEventError(p, problem, data) {
  const err = new Error(`rosetta: upstream SSE data ${problem} for target '${p}': ${data.slice(0, 120)}`);
  err.code = 'ROSETTA_INVALID_SSE_EVENT';
  return err;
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
    // A malformed chunk must surface as a stream failure, not vanish: quietly
    // skipping it would turn a broken/truncated upstream stream into a 200
    // that silently loses the events after (or the terminal event of) the
    // bad chunk. Throwing routes through the proxy's existing stream-error
    // path (Responses `error` event mid-stream; ROSETTA_TRANSLATION_ERROR
    // for a buffered response / failover on the stateless path).
    throw invalidSseEventError(p, 'is not valid JSON', data);
  }
  if (!obj || typeof obj !== 'object') {
    throw invalidSseEventError(p, 'is not a JSON object', data);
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
  chatResponseConverter,
  sourceShape,
  validateTranslateRequest,
  translateRequest,
  translateResponse,
  translateStream,
  targetUpstreamPath,
  geminiSdkToRest,
  serializeResponsesEvent,
  responsesErrorEvent,
  parseSSE,
  parseUpstreamSSEEvent,
  MAX_SSE_BUFFER_LENGTH,
  SSE_BUFFER_LIMIT,
  ROSETTA_CAPABILITY_MATRIX,
};
