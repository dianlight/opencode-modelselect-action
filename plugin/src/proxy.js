'use strict';

/**
 * Localhost forwarding proxy for the single `modelselect` virtual provider.
 *
 * Why this exists: OpenCode pins the dispatch endpoint to the session's
 * provider (live-verified: `opencode` → `.../inference/openai/v1`,
 * `opencode-go` → `.../inference/go/openai/v1`). A standalone virtual
 * provider can therefore only reach both real endpoints by BEING the
 * endpoint: the plugin registers `modelselect` with a `baseURL` pointing
 * here, and this proxy forwards each request to the provider origin using
 * the model's published base path when available, preserving the path the
 * driver chose (the per-turn `api` sync keeps pointing the virtual models at
 * the pick's protocol, so chat/completions vs /responses vs /messages works).
 *
 * Session requests carry routing metadata on `x-modelselect-*` headers,
 * stamped by the `http.request` hook after the plugin resolved the real pick.
 * Those are relayed byte-for-byte (including SSE) so the `http.response`
 * fail-soft hook still sees the real failure it classifies.
 *
 * Stateless callers (OpenChamber Small Model, OpenCode one-shot title /
 * generate) have no session and therefore no headers. For those the proxy
 * resolves a pick from the `small-model` task chain and owns the failover:
 * a failed candidate is reported to the plugin and the next chain candidate
 * is tried IN THE SAME REQUEST. The response is buffered for stateless calls
 * so an error body can be classified before it is relayed; session traffic
 * still streams untouched.
 *
 * Zero dependencies, Node >= 20. Binds 127.0.0.1 only, ephemeral port.
 * Never logs bodies or tokens.
 */

const http = require('node:http');
const { classifyModelMissing, classifyFreeFailure, isProtocolMismatch, isRefusal, isInvalidRequest, isInvalidOutput } = require('./shared/core/free-quota');
const rosetta = require('./shared/rosetta-translate');

const HEADER_PROVIDER = 'x-modelselect-provider';
const HEADER_MODEL = 'x-modelselect-model';
const HEADER_ENDPOINT = 'x-modelselect-endpoint';
const HEADER_ENDPOINT_PATH = 'x-modelselect-endpoint-path';
const HEADER_VIRTUAL = 'x-modelselect-virtual';

// Hop-by-hop / framing headers that must never be forwarded.
const SKIP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  HEADER_ENDPOINT_PATH,
  HEADER_VIRTUAL,
]);

const SKIP_RESPONSE_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection', 'content-encoding']);

const MAX_BODY_BYTES = 50 * 1024 * 1024;
// Runaway guard for a stateless failover walk. The real bound is the chain
// the resolver returns (one ranked list, walked to exhaustion): the Small
// Model must succeed whenever ANY model in that chain can answer, so a fixed
// count below the chain length — the old hard-coded 8 against a 15-id
// `small-model` chain — silently dropped candidates that could have replied.
const STATELESS_ATTEMPTS_GUARD = 32;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        try {
          req.destroy();
        } catch {
          // ignore
        }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Our registered baseURL ends in /v1 and the driver appends the protocol
// path (e.g. /v1/chat/completions). Forward the path after that prefix so
// the upstream base (which also ends in /v1) receives the driver's choice.
function upstreamPath(incomingPathname) {
  if (incomingPathname === '/v1') return '/';
  if (incomingPathname.startsWith('/v1/')) return incomingPathname.slice(3);
  return incomingPathname;
}

function safeEndpointBasePath(value) {
  const raw = String(value ?? '').trim();
  if (!raw.startsWith('/') || raw.startsWith('//') || !/^\/[A-Za-z0-9._~/-]*$/.test(raw)) return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..')) return null;
  return parts.length ? `/${parts.join('/')}` : '/';
}

function sendJson(res, status, obj) {
  const text = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/**
 * Decide whether a stateless upstream response means "this chain candidate
 * cannot answer". The proxy retries broadly — including auth/permission
 * failures, which may belong to only one of the two providers — because the
 * request must succeed if ANY model in the chain can answer. Only a plainly
 * malformed request (400 with no model/quota/protocol wording) is relayed
 * untouched: another model cannot fix the caller's payload.
 */
function classifyStatelessFailure(status, bodyText) {
  const s = Number(status);
  const text = String(bodyText ?? '');
  const classified = classifyFreeFailure(s, text);
  if (isProtocolMismatch(null, text) || classifyModelMissing(null, text)) {
    return { retry: true, latch: false };
  }
  // Refusal / request-shape validation: this candidate cannot answer (its
  // policy refused, or its endpoint rejected the history shape), but the
  // next candidate re-shapes/re-judges the same request. Never latch —
  // neither signal says the model is dead. A 200 refusal is structural
  // only (`content_filter` finish, `refusal` part/field) so a normal
  // answer discussing refusals is never retried away.
  if (isRefusal(null, text)) {
    return { retry: true, latch: false, kind: 'refusal' };
  }
  if (isInvalidRequest(null, text)) {
    return { retry: true, latch: false, kind: 'invalid-request' };
  }
  // Truncated stream surfaced inside a buffered 200 body (an embedded
  // invalid-output envelope): this candidate's stream cannot complete,
  // the next candidate's may. Never latch. The error-envelope gate keeps
  // a normal answer merely discussing stream truncation from retrying.
  if (s >= 200 && s < 300 && /"error"\s*:\s*\{/.test(text) && isInvalidOutput(null, text)) {
    return { retry: true, latch: false, kind: 'invalid-output' };
  }
  if (s === 400 && !classified.exhausted) return { retry: false, latch: false };
  // A rejected key is its own latch kind, never a paid-side limit. Keep the
  // existing latch-on/off behavior (only a quota-worded body latched before).
  if (s === 401) return { retry: true, latch: classified.exhausted, kind: 'auth' };
  // Some providers answer HTTP 200 with an error envelope. Only treat it as
  // a model failure when it is clearly an error object, never a payload with
  // an innocuous "error: null" field.
  const embeddedError = s >= 200 && s < 300 && /"error"\s*:\s*\{/.test(text);
  if (embeddedError || classified.exhausted || classified.rateLimited || s === 402 || s === 429) {
    return {
      retry: true,
      latch: true,
      kind: classified.rateLimited ? 'rate-limit' : classified.exhausted ? 'exhaustion' : 'paid-limit',
    };
  }
  if (Number.isFinite(s) && s >= 400) return { retry: true, latch: false };
  return { retry: false, latch: false };
}

async function collectUpstream(upstreamRes) {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  const chunks = [];
  for await (const chunk of upstreamRes.body || []) chunks.push(chunk);
  const body = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { status: upstreamRes.status, headers, body, text: body.toString('utf8') };
}

function relayBuffered(res, collected) {
  res.writeHead(collected.status, collected.headers);
  res.end(collected.body);
  return true;
}

async function relayStreaming(res, upstreamRes) {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  res.writeHead(upstreamRes.status, headers);
  if (upstreamRes.body) {
    for await (const chunk of upstreamRes.body) {
      if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
    }
  }
  res.end();
}

async function* iterateBody(body) {
  if (!body) return;
  if (typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) yield chunk;
    return;
  }
  // ReadableStream reader fallback
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) yield value;
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    return;
  }
}

async function* parseUpstreamSSEStream(protocol, body) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of iterateBody(body)) {
    buf += decoder.decode(chunk, { stream: true });
    const parsed = rosetta.parseSSE(buf);
    buf = parsed.rest;
    for (const ev of parsed.events) {
      const obj = rosetta.parseUpstreamSSEEvent(protocol, ev);
      if (obj) yield obj;
    }
  }
  buf += decoder.decode();
  if (buf.trim()) {
    const parsed = rosetta.parseSSE(buf + '\n\n');
    for (const ev of parsed.events) {
      const obj = rosetta.parseUpstreamSSEEvent(protocol, ev);
      if (obj) yield obj;
    }
  }
}

const TERMINAL_RESPONSES_EVENTS = new Set([
  'response.completed',
  'response.failed',
  'response.incomplete',
  'error',
]);

async function relayTranslatedStreaming(res, upstreamRes, protocol, converter) {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  headers['content-type'] = 'text/event-stream; charset=utf-8';
  delete headers['content-length'];
  res.writeHead(upstreamRes.status, headers);
  const writeEvent = async (event) => {
    if (res.destroyed || res.writableEnded) return false;
    const sse = rosetta.serializeResponsesEvent(event);
    if (!sse) return true;
    if (!res.write(sse)) await new Promise((r) => res.once('drain', r));
    return true;
  };
  let terminal = false;
  try {
    const upstreamEvents = parseUpstreamSSEStream(protocol, upstreamRes.body);
    for await (const outEvent of rosetta.translateStream(protocol, converter, upstreamEvents)) {
      // Client disconnected: stop consuming upstream instead of translating
      // into a closed socket.
      if (res.destroyed || res.writableEnded) break;
      if (outEvent && TERMINAL_RESPONSES_EVENTS.has(String(outEvent.type ?? ''))) terminal = true;
      await writeEvent(outEvent);
    }
    // A stream that ends without a terminal event is a failure, not an empty
    // answer: say so instead of closing a 200 that looks successful.
    if (!terminal) {
      await writeEvent(
        rosetta.responsesErrorEvent('upstream stream ended without a terminal event'),
      );
    }
  } catch (err) {
    await writeEvent(
      rosetta.responsesErrorEvent(`stream translation failed (${err?.message ?? err})`),
    );
  } finally {
    if (!res.writableEnded) res.end();
  }
}

/**
 * A terminal upstream error must never go through a response converter:
 * rosetta would either throw or emit an empty success shape, hiding the
 * failure. Preserve status + message in a Responses-shaped error envelope.
 */
function upstreamErrorEnvelope(collected) {
  let message = String(collected?.text ?? '').slice(0, 2000) || `upstream error ${collected?.status ?? 502}`;
  try {
    const json = JSON.parse(collected.text);
    message = json?.error?.message ?? json?.message ?? message;
  } catch {
    // keep the raw body as the message
  }
  const text = JSON.stringify({
    error: { message: String(message), type: 'upstream_error', code: 'upstream_error' },
  });
  return {
    status: collected.status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: Buffer.from(text),
    text,
  };
}

async function translateBufferedResponse(collected, protocol, converter) {
  if (collected.status >= 400) return upstreamErrorEnvelope(collected);
  const ct = String(collected?.headers?.['content-type'] ?? '').toLowerCase();
  const isSSE = ct.includes('text/event-stream');
  if (isSSE) {
    // Parse buffered SSE, feed through converter, re-serialize as Responses SSE
    const events = [];
    const parsed = rosetta.parseSSE(String(collected.text ?? '') + '\n\n');
    for (const ev of parsed.events) {
      const obj = rosetta.parseUpstreamSSEEvent(protocol, ev);
      if (obj) events.push(obj);
    }
    async function* gen() { for (const e of events) yield e; }
    const outEvents = [];
    for await (const outEvent of rosetta.translateStream(protocol, converter, gen())) outEvents.push(outEvent);
    const body = outEvents.map(rosetta.serializeResponsesEvent).join('');
    return {
      status: collected.status,
      headers: { ...collected.headers, 'content-type': 'text/event-stream; charset=utf-8' },
      body: Buffer.from(body),
      text: body,
    };
  }
  // Non-SSE: must be JSON. Relaying an unparseable body untranslated would
  // hand the Responses client a foreign protocol payload it cannot decode.
  let json;
  try {
    json = JSON.parse(collected.text);
  } catch {
    const err = new Error('upstream response is not valid JSON');
    err.code = 'ROSETTA_INVALID_RESPONSE';
    throw err;
  }
  const translated = rosetta.translateResponse(protocol, converter, json);
  const body = Buffer.from(JSON.stringify(translated));
  return {
    status: collected.status,
    headers: { ...collected.headers, 'content-type': 'application/json; charset=utf-8' },
    body,
    text: body.toString('utf8'),
  };
}

/**
 * Start the proxy. `getUpstream(providerID)` returns
 * `{ baseURL, headers } | null`; `getToken()` returns the bearer token
 * ('' when none — the request then goes out without one, same as today).
 * Resolves `{ port, close }`. The listening socket is unref'd so unit
 * tests don't hang on exit; the OpenCode host stays alive on its own.
 */
async function startProxy({
  getUpstream,
  getToken,
  resolveFallback,
  isVirtualModel,
  onStatelessFailure,
  verbose,
} = {}) {
  // virtualId -> the upstream that answered last time. A stateless call
  // (warming, title, compaction) starts from it instead of re-walking the
  // whole ranked chain; a failure falls back to the chain from the start.
  const lastStatelessRef = new Map();
  const logCandidate = (virtualId, providerID, model, status, text, verdict) => {
    if (!verbose) return;
    const snippet = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const outcome = verdict && verdict.retry
      ? `retry${verdict.kind ? ' ' + verdict.kind : ''}`
      : 'terminal';
    console.log(
      `[modelselect] stateless ${virtualId}: ${providerID}/${model} -> ${status} ${outcome}` +
        (snippet ? ` · ${snippet}` : ''),
    );
  };
  const server = http.createServer(async (req, res) => {
    try {
      const raw = await readBody(req);
      const inUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const stampedProvider = String(req.headers[HEADER_PROVIDER] ?? '').trim();
      const stampedModel = String(req.headers[HEADER_MODEL] ?? '').trim();
      const stampedEndpoint = String(req.headers[HEADER_ENDPOINT] ?? '').trim();
      const stampedEndpointPath = safeEndpointBasePath(req.headers[HEADER_ENDPOINT_PATH]);
      const stampedVirtual = String(req.headers[HEADER_VIRTUAL] ?? '').trim();
      let parsedBody = null;
      if (raw.length) {
        try {
          parsedBody = JSON.parse(raw.toString('utf8'));
        } catch {
          // Non-JSON body: forward untouched.
        }
      }
      // Stateless callers dispatch through the virtual model without a
      // session and therefore without the routing headers. Resolve a pick
      // from the small-model chain here and own the failover inside this
      // request, so a dead candidate cannot surface as the host's generic
      // "Small Model could not complete this action" error.
      const stateless = !stampedProvider || !stampedModel;
      let virtualId = null;
      if (stateless) {
        virtualId = parsedBody && typeof parsedBody.model === 'string' ? parsedBody.model : '';
        if (!resolveFallback || !isVirtualModel || !isVirtualModel(virtualId)) {
          sendJson(res, 400, {
            error: { message: 'modelselect proxy: missing routing headers (not a virtual request?)' },
          });
          return;
        }
      }
      const tried = [];
      let lastFailure = null;
      let lastFailureProtocol = null;
      let lastFailureConverter = null;
      let attempts = stateless ? STATELESS_ATTEMPTS_GUARD : 1;
      // Stateless calls resolve the ranked chain ONCE and walk it in order;
      // `statelessAt` is the cursor. Legacy resolvers that return a bare pick
      // (no `chain`) are treated as a one-element chain.
      let statelessChain = null;
      let statelessAt = 0;
      let stickyFirst = '';
      const originalParsedBody = parsedBody && typeof parsedBody === 'object' ? JSON.parse(JSON.stringify(parsedBody)) : null;
      const isRosettaRequest = stampedVirtual === 'auto-rosetta' || (stateless && virtualId === 'auto-rosetta');
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        let providerID = stampedProvider;
        let model = stampedModel;
        let endpoint = stampedEndpoint;
        let endpointBasePath = stampedEndpointPath;
        if (stateless) {
          if (!statelessChain) {
            let resolved = null;
            try {
              resolved = await resolveFallback({ virtualId, body: parsedBody, pathname: inUrl.pathname, tried });
            } catch (err) {
              sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
              return;
            }
            if (!resolved) break;
            const ranked = Array.isArray(resolved.chain)
              ? resolved.chain.filter((c) => c && c.providerID && c.id)
              : null;
            statelessChain = ranked && ranked.length
              ? ranked
              : (resolved.providerID && resolved.id ? [resolved] : null);
            if (!statelessChain) break;
            // The bound comes from the chain itself, capped by the guard.
            attempts = Math.min(statelessChain.length, STATELESS_ATTEMPTS_GUARD);
            statelessAt = 0;
            // Start from the upstream that answered last time when it is
            // still in the chain; the first failure drops back to the
            // original order (the while below starts at index 0).
            const last = lastStatelessRef.get(virtualId) || '';
            stickyFirst = last && statelessChain.some((c) => c && c.providerID && c.id && `${c.providerID}/${c.id}` === last)
              ? last
              : '';
          }
          let pick = null;
          let fullRef = '';
          if (stickyFirst) {
            const cand = statelessChain.find(
              (c) => c && c.providerID && c.id && `${c.providerID}/${c.id}` === stickyFirst,
            );
            stickyFirst = '';
            if (cand && !tried.includes(`${cand.providerID}/${cand.id}`)) {
              pick = cand;
              fullRef = `${cand.providerID}/${cand.id}`;
            }
          }
          while (!pick && statelessAt < statelessChain.length) {
            const candidate = statelessChain[statelessAt];
            statelessAt += 1;
            if (!candidate || !candidate.providerID || !candidate.id) continue;
            const ref = `${candidate.providerID}/${candidate.id}`;
            if (tried.includes(ref)) continue;
            pick = candidate;
            fullRef = ref;
            break;
          }
          if (!pick) break;
          providerID = String(pick.providerID);
          model = String(pick.id);
          endpoint = String(pick.endpoint ?? endpoint ?? '').trim();
          endpointBasePath = safeEndpointBasePath(pick.endpointPath) || endpointBasePath;
          tried.push(fullRef);
        }
        const up = getUpstream ? getUpstream(providerID) : null;
        if (!up || !up.baseURL) {
          if (!stateless) {
            sendJson(res, 502, { error: { message: `modelselect proxy: no upstream for provider '${providerID}'` } });
            return;
          }
          lastFailure = {
            status: 502,
            headers: { 'content-type': 'application/json' },
            body: Buffer.from(JSON.stringify({ error: { message: `modelselect proxy: no upstream for provider '${providerID}'` } })),
            text: `no upstream for provider ${providerID}`,
          };
          continue;
        }
        // For auto-rosetta, null/unknown endpoint means the upstream default (chat).
        const targetProtocol = rosetta.normalizeTargetProtocol(endpoint || (isRosettaRequest ? 'chat' : 'responses'));
        const translate = isRosettaRequest && targetProtocol !== 'responses';
        let out = raw.length ? raw.toString('utf8') : '';
        let requestStream = false;
        let rosettaConverter = null;
        if (translate) {
          const sourceBody = originalParsedBody || parsedBody;
          if (!sourceBody || typeof sourceBody !== 'object') {
            const msg = 'modelselect proxy: rosetta translation requires JSON body';
            if (!stateless) { sendJson(res, 400, { error: { message: msg } }); return; }
            lastFailure = { status: 400, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error: { message: msg } })), text: msg };
            continue;
          }
          try {
            const reqForTranslate = JSON.parse(JSON.stringify(sourceBody));
            reqForTranslate.model = model; // upstream model id
            const translated = rosetta.translateRequest(targetProtocol, reqForTranslate);
            rosettaConverter = translated.converter;
            requestStream = Boolean(translated.stream);
            let bodyToSend = translated.request;
            if (bodyToSend && typeof bodyToSend === 'object') {
              // ensure model id in upstream request when applicable
              if (targetProtocol !== 'google') bodyToSend.model = model;
            }
            out = JSON.stringify(bodyToSend);
          } catch (err) {
            const reason = [err?.code, err?.message].filter(Boolean).join(': ');
            const shape = sourceBody && typeof sourceBody === 'object'
              ? `target=${targetProtocol} keys=[${Object.keys(sourceBody).join(',')}] input=${Array.isArray(sourceBody.input) ? 'array' : typeof sourceBody.input}`
              : `target=${targetProtocol}`;
            const msg = `modelselect proxy: translation failed (${reason || err}) [${shape}]`;
            if (!stateless) { sendJson(res, 502, { error: { message: msg, code: err?.code || 'ROSETTA_TRANSLATION_ERROR' } }); return; }
            // Translation failure is not a model quota signal; try next candidate.
            lastFailure = { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error: { message: msg, code: err?.code || 'ROSETTA_TRANSLATION_ERROR' } })), text: msg };
            lastFailureProtocol = 'responses';
            lastFailureConverter = null;
            continue;
          }
        } else {
          // passthrough: rewrite model id as before (legacy behavior unchanged)
          if (out && parsedBody && typeof parsedBody === 'object' && parsedBody.model !== undefined) {
            parsedBody.model = model;
            out = JSON.stringify(parsedBody);
          }
        }
        let upstreamBase = endpointBasePath
          ? `${new URL(up.baseURL).origin}${endpointBasePath}`
          : String(up.baseURL).replace(/\/+$/, '');
        let targetPath = upstreamPath(inUrl.pathname);
        let targetSearch = inUrl.search;
        if (translate) {
          const tp = rosetta.targetUpstreamPath(targetProtocol, { model, stream: requestStream });
          // tp may include query (e.g. ?alt=sse) for google streaming
          const qIdx = tp.indexOf('?');
          if (qIdx >= 0) {
            targetPath = tp.slice(0, qIdx);
            targetSearch = tp.slice(qIdx);
          } else {
            targetPath = tp;
            targetSearch = '';
          }
          // Google translation: ensure the base points at the google root
          // (endpointBasePath is usually /inference/google; tp already has /v1beta/...)
          if (targetProtocol === 'google' && !endpointBasePath) {
            const b = String(up.baseURL ?? '').replace(/\/+$/, '');
            if (b.endsWith('/openai/v1')) upstreamBase = b.slice(0, -'/openai/v1'.length) + '/google';
          }
        }
        const target = `${upstreamBase}${targetPath}${targetSearch}`;
        const headers = {};
        for (const [k, v] of Object.entries(up.headers || {})) {
          if (v !== undefined) headers[String(k).toLowerCase()] = v;
        }
        for (const [k, v] of Object.entries(req.headers || {})) {
          const lk = String(k).toLowerCase();
          if (SKIP_REQUEST_HEADERS.has(lk) || v === undefined) continue;
          headers[lk] = v;
        }
        if (!headers.authorization) {
          const token = getToken ? getToken() : '';
          if (token) headers.authorization = `Bearer ${token}`;
        }
        const method = String(req.method || 'POST').toUpperCase();
        const hasBody = out.length > 0 && method !== 'GET' && method !== 'HEAD';
        if (hasBody) {
          headers['content-type'] = headers['content-type'] || 'application/json';
          headers['content-length'] = String(Buffer.byteLength(out));
        } else {
          delete headers['content-length'];
          delete headers['content-type'];
        }
        if (verbose) {
          console.log(`[modelselect] proxy → ${providerID}/${model} (${method} ${new URL(target).pathname})`);
        }
        let upstreamRes;
        try {
          upstreamRes = await fetch(target, {
            method,
            headers,
            body: hasBody ? out : undefined,
          });
        } catch (err) {
          if (!stateless) throw err;
          lastFailure = {
            status: 502,
            headers: { 'content-type': 'application/json' },
            body: Buffer.from(
              JSON.stringify({ error: { message: `modelselect proxy: ${err?.message ?? err}` } }),
            ),
            text: `transport failure: ${err?.message ?? err}`,
          };
          if (verbose) {
            console.log(
              `[modelselect] stateless ${virtualId}: ${providerID}/${model} unreachable (${err?.message ?? err}); trying next chain candidate`,
            );
          }
          continue;
        }
        if (translate) {
          // Translation path: always produce Responses-shaped output.
          if (stateless) {
            let collected;
            try {
              collected = await collectUpstream(upstreamRes);
            } catch (err) {
              lastFailure = {
                status: 502,
                headers: { 'content-type': 'application/json' },
                body: Buffer.from(JSON.stringify({ error: { message: `modelselect proxy: ${err?.message ?? err}` } })),
                text: `stream failure: ${err?.message ?? err}`,
              };
              continue;
            }
            const verdict = classifyStatelessFailure(collected.status, collected.text);
            logCandidate(virtualId, providerID, model, collected.status, collected.text, verdict);
            if (verdict.retry) {
              lastFailure = collected; // keep raw; will be translated if terminal
              lastFailureProtocol = targetProtocol;
              lastFailureConverter = rosettaConverter;
              if (verdict.latch && onStatelessFailure) {
                try {
                  await onStatelessFailure({
                    virtualId,
                    providerID,
                    model,
                    status: collected.status,
                    bodyText: collected.text,
                    kind: verdict.kind,
                  });
                } catch {}
              }
              if (verbose) {
                console.log(`[modelselect] stateless ${virtualId}: ${providerID}/${model} failed (${collected.status}); trying next chain candidate`);
              }
              continue;
            }
            try {
              const translated = await translateBufferedResponse(collected, targetProtocol, rosettaConverter);
              if (collected.status < 400 && tried.length) {
                lastStatelessRef.set(virtualId, tried[tried.length - 1]);
              }
              relayBuffered(res, translated);
              return;
            } catch (err) {
              const msg = `modelselect proxy: response translation failed (${err?.message ?? err})`;
              lastFailure = { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error: { message: msg, code: 'ROSETTA_TRANSLATION_ERROR' } })), text: msg };
              lastFailureProtocol = 'responses';
              lastFailureConverter = null;
              if (verbose) console.log(`[modelselect] stateless ${virtualId}: ${providerID}/${model} response translation failed; trying next chain candidate`);
              continue;
            }
          }
          // Stamped/session: never stream an upstream error through the
          // converter (it would arrive as an empty success or vanish).
          if (upstreamRes.status >= 400) {
            let collected;
            try {
              collected = await collectUpstream(upstreamRes);
            } catch (err) {
              sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
              return;
            }
            // Auto-rosetta owns its upstream failures: a concrete model error
            // (usage limit, auth, removed endpoint, 5xx, protocol miss) is NOT
            // forwarded to the host as a provider error. It is managed inside
            // the proxy: latch the concrete model + notify, record the
            // failure, and return a retryable modelselect error (503, never
            // `provider.quota`/429/401) so modelselect's own retry hook drives
            // chain failover. The host can then only see a terminal error once
            // `forceFailoverRetry` runs out of candidates.
            const verdict = classifyStatelessFailure(collected.status, collected.text);
            logCandidate(stampedVirtual || virtualId || '-', providerID, model, collected.status, collected.text, verdict);
            if (isRosettaRequest && verdict.retry) {
              // Latch only a dead-model signal (quota verdict or an auth
              // rejection); a transient 5xx/404 stays excluded by the
              // session's tried list for this episode, not for hours.
              const shouldLatch = verdict.latch || collected.status === 401 || collected.status === 403;
              if (shouldLatch && onStatelessFailure) {
                try {
                  await onStatelessFailure({
                    virtualId: stampedVirtual,
                    providerID,
                    model,
                    status: collected.status,
                    bodyText: collected.text,
                    kind: verdict.kind ?? (collected.status === 429 ? 'paid-limit' : 'error'),
                  });
                } catch {
                  // a latch is an optimization; never break the request
                }
              }
              lastFailure = collected;
              const quota = collected.status === 429;
              if (verbose) {
                console.log(`[modelselect] proxy rosetta upstream error ${providerID}/${model} (${collected.status}); managing failover inside proxy; not forwarding provider error`);
              }
              sendJson(res, 503, {
                error: {
                  message: quota
                    ? `modelselect proxy: upstream usage limit on ${providerID}/${model}; failing over inside proxy (not forwarding 429)`
                    : `modelselect proxy: upstream error ${collected.status} on ${providerID}/${model}; failing over inside proxy (not forwarding provider error)`,
                  type: quota ? 'modelselect_upstream_quota' : 'modelselect_upstream_retry',
                  code: quota ? 'modelselect_upstream_quota' : 'modelselect_upstream_retry',
                },
              });
              return;
            }
            relayBuffered(res, upstreamErrorEnvelope(collected));
            return;
          }
          // Content-type is authoritative: a JSON upstream response is
          // buffered and converted, never fed to the SSE chunk converter
          // (which would silently drop its content).
          const ct = String(upstreamRes.headers.get('content-type') ?? '').toLowerCase();
          const streamingUpstream = ct.includes('text/event-stream') || (requestStream && !ct);
          if (streamingUpstream) {
            try {
              await relayTranslatedStreaming(res, upstreamRes, targetProtocol, rosettaConverter);
              return;
            } catch (err) {
              if (!res.headersSent) {
                sendJson(res, 502, { error: { message: `modelselect proxy: stream translation failed (${err?.message ?? err})` } });
              } else {
                try { res.end(); } catch {}
              }
              return;
            }
          }
          let collected;
          try {
            collected = await collectUpstream(upstreamRes);
          } catch (err) {
            sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
            return;
          }
          try {
            const translated = await translateBufferedResponse(collected, targetProtocol, rosettaConverter);
            relayBuffered(res, translated);
            return;
          } catch (err) {
            sendJson(res, 502, { error: { message: `modelselect proxy: response translation failed (${err?.message ?? err})` } });
            return;
          }
        }
        if (stateless) {
          let collected;
          try {
            collected = await collectUpstream(upstreamRes);
          } catch (err) {
            lastFailure = {
              status: 502,
              headers: { 'content-type': 'application/json' },
              body: Buffer.from(
                JSON.stringify({ error: { message: `modelselect proxy: ${err?.message ?? err}` } }),
              ),
              text: `stream failure: ${err?.message ?? err}`,
            };
            continue;
          }
          const verdict = classifyStatelessFailure(collected.status, collected.text);
          lastFailure = collected;
          logCandidate(virtualId, providerID, model, collected.status, collected.text, verdict);
          if (verdict.retry) {
            if (verdict.latch && onStatelessFailure) {
              try {
                await onStatelessFailure({
                  virtualId,
                  providerID,
                  model,
                  status: collected.status,
                  bodyText: collected.text,
                  kind: verdict.kind,
                });
              } catch {
                // A latch is an optimization; never break the request on it.
              }
            }
            if (verbose) {
              console.log(
                `[modelselect] stateless ${virtualId}: ${providerID}/${model} failed (${collected.status}); trying next chain candidate`,
              );
            }
            continue;
          }
          if (collected.status < 400 && tried.length) {
            lastStatelessRef.set(virtualId, tried[tried.length - 1]);
          }
          relayBuffered(res, collected);
          return;
        }
        await relayStreaming(res, upstreamRes);
        return;
      }
      if (stateless && lastFailure) {
        if (isRosettaRequest && lastFailureProtocol && lastFailureProtocol !== 'responses' && lastFailureConverter) {
          try {
            const translated = await translateBufferedResponse(lastFailure, lastFailureProtocol, lastFailureConverter);
            relayBuffered(res, translated);
            return;
          } catch {
            // Fall back to a Responses-shaped error envelope
            const msg = lastFailure.text || `upstream error ${lastFailure.status}`;
            sendJson(res, lastFailure.status || 502, { error: { message: msg, type: 'upstream_error' } });
            return;
          }
        }
        relayBuffered(res, lastFailure);
        return;
      }
      sendJson(res, 503, {
        error: { message: `modelselect proxy: no route for virtual model '${virtualId || ''}'` },
      });
    } catch (err) {
      try {
        sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
      } catch {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
  });
  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      try {
        server.unref();
      } catch {
        // ignore
      }
      resolve();
    });
  });
  const port = server.address().port;
  async function close() {
    for (const s of sockets) {
      try {
        s.destroy();
      } catch {
        // ignore
      }
    }
    await new Promise((resolve) => server.close(resolve));
  }
  return { port, close };
}

module.exports = {
  startProxy,
  classifyStatelessFailure,
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  HEADER_ENDPOINT_PATH,
  HEADER_VIRTUAL,
  upstreamPath,
  safeEndpointBasePath,
};
