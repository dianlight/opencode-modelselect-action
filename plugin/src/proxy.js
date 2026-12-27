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
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { decideFailover } = require('./shared/core/failover');
const { FREE_RATE_LIMIT_TTL_MS, explicitRefusalCapable } = require('./shared/core/free-quota');
const { waitAndPlanRateLimitRetries, DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS } = require('./shared/rate-limit-retry');
const rosetta = require('./shared/rosetta-translate');
const llmBridge = require('./shared/llm-bridge-translate');
const { versionAtLeast } = require('./shared/version-check');

const gunzip = promisify(zlib.gunzip);
const gzip = promisify(zlib.gzip);

const HEADER_PROVIDER = 'x-modelselect-provider';
const HEADER_MODEL = 'x-modelselect-model';
const HEADER_ENDPOINT = 'x-modelselect-endpoint';
const HEADER_ENDPOINT_PATH = 'x-modelselect-endpoint-path';
const HEADER_PROTOCOL = 'x-modelselect-protocol';
const HEADER_VIRTUAL = 'x-modelselect-virtual';

// Hop-by-hop / framing headers that must never be forwarded. content-encoding
// is owned by the proxy: a gzip body is re-encoded deliberately (see below),
// any other encoding is rejected, so the inbound value is never copied.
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
  'content-encoding',
  HEADER_PROVIDER,
  HEADER_MODEL,
  HEADER_ENDPOINT,
  HEADER_ENDPOINT_PATH,
  HEADER_PROTOCOL,
  HEADER_VIRTUAL,
]);

// Inbound credentials belong to the caller, never to the upstream: the
// upstream is authenticated by its own captured headers or getToken(provider).
// A full header allowlist is not feasible here (the proxy fronts arbitrary
// OpenAI/Anthropic/Google-compatible providers with their own protocol
// headers), so the contract is "credential-shaped names never pass" plus
// provider headers winning over caller headers.
const CREDENTIAL_REQUEST_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'cookie2',
  'x-api-key',
  'api-key',
]);
const CREDENTIAL_HEADER_RE = /(?:^|[-_])(?:authorization|cookie|api[-_]?key|token|secret|password)(?:$|[-_])/;

function isCredentialHeader(name) {
  const lk = String(name).toLowerCase();
  return CREDENTIAL_REQUEST_HEADERS.has(lk) || CREDENTIAL_HEADER_RE.test(lk);
}

const SKIP_RESPONSE_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection']);

const MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_UPSTREAM_BODY_BYTES = 50 * 1024 * 1024;
// Stateless calls (Small Model, title/generate/compaction) are short buffered
// requests, so both bounds are safe there. Session traffic streams and has no
// proxy-side timeout: a long generation is bounded by the host, and only a
// downstream disconnect aborts it.
const UPSTREAM_ATTEMPT_TIMEOUT_MS = 60 * 1000;
// Keep the whole walk below the smallest host generation budget seen around
// the Small Model call (OpenChamber aborts the send at 120s for small
// prompts): a deadline above it can only ever be killed by the host, never
// report its own failure.
const STATELESS_WALK_DEADLINE_MS = 110 * 1000;
// A candidate that hit the attempt timeout is hung, not merely slow: remember
// it briefly so the next stateless call does not start on it again and burn
// the host budget the same way. Not a quota latch: no file, no hours.
const SLOW_STATELESS_REF_TTL_MS = 2 * 60 * 1000;
// Runaway guard for a stateless failover walk. The real bound is the chain
// the resolver returns (one ranked list, walked to exhaustion): the Small
// Model must succeed whenever ANY model in that chain can answer, so a fixed
// count below the chain length — the old hard-coded 8 against a 15-id
// `small-model` chain — silently dropped candidates that could have replied.
const STATELESS_ATTEMPTS_GUARD = 32;

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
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

// Request body compression. OpenCode >=2.4.3 gzips bodies to OpenCode
// endpoints; only gzip is decoded, anything else is rejected explicitly
// instead of forwarding bytes the proxy cannot inspect or rewrite.
const GZIP_ENCODINGS = new Set(['gzip', 'x-gzip']);

// Prompt-cache prefix. OpenCode >=2.3.2 sends the system prompt as a leading
// `developer` item in a Responses `input` array for GPT-6.2 routes, and that
// item is the cacheable prefix from the second step on. Below the floor (or
// with no version, e.g. a bare harness) the capture is disabled and handling
// is unchanged. When enabled, the proxy captures the prefix once per request
// and restores it into every candidate body: byte-identical on the Responses
// passthrough, and spliced back as the target protocol's system/developer
// slot after rosetta translation. If it cannot be restored, the candidate
// fails explicitly instead of silently discarding the prefix.
const CACHE_PREFIX_FLOOR = '2.3.2';

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      if (typeof part.text === 'string') return part.text;
      if (typeof part.content === 'string') return part.content;
      return '';
    })
    .join('');
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Capture the leading developer item of a Responses body, or null. */
function captureCachePrefix(body, opencodeVersion) {
  if (!versionAtLeast(opencodeVersion, CACHE_PREFIX_FLOOR)) return null;
  if (!body || typeof body !== 'object' || !Array.isArray(body.input) || !body.input.length) return null;
  const first = body.input[0];
  if (!first || typeof first !== 'object' || String(first.role ?? '').trim() !== 'developer') return null;
  const text = contentText(first.content);
  if (!text) return null;
  return { item: cloneJson(first), text };
}

function targetPrefixText(protocol, body) {
  if (!body || typeof body !== 'object') return '';
  if (protocol === 'chat') {
    const first = Array.isArray(body.messages) ? body.messages[0] : null;
    return first && (first.role === 'developer' || first.role === 'system') ? contentText(first.content) : '';
  }
  if (protocol === 'messages') {
    return typeof body.system === 'string' ? body.system : contentText(body.system);
  }
  if (protocol === 'google') {
    const parts = body.systemInstruction?.parts ?? body.config?.systemInstruction?.parts;
    return Array.isArray(parts) ? parts.map((part) => part?.text ?? '').join('') : '';
  }
  const first = Array.isArray(body.input) ? body.input[0] : null;
  return first && typeof first === 'object' && String(first.role ?? '').trim() === 'developer'
    ? contentText(first.content)
    : '';
}

/**
 * Restore the captured prefix into a candidate body (in place). Throws with
 * code `MODELSELECT_CACHE_PREFIX` when the target shape has no slot the
 * captured text can occupy, so the caller can exclude the candidate
 * explicitly rather than forward a prefix-less body.
 */
function restoreCachePrefix(protocol, body, captured) {
  if (!captured || !body || typeof body !== 'object') return body;
  if (protocol === 'chat') {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const first = messages[0];
    if (first && (first.role === 'developer' || first.role === 'system')) {
      if (contentText(first.content) !== captured.text) first.content = captured.text;
    } else {
      messages.unshift({ role: 'developer', content: captured.text });
    }
    body.messages = messages;
  } else if (protocol === 'messages') {
    body.system = captured.text;
  } else if (protocol === 'google') {
    body.systemInstruction = { parts: [{ text: captured.text }] };
  } else {
    const input = Array.isArray(body.input) ? body.input : [];
    if (input[0] && typeof input[0] === 'object' && String(input[0].role ?? '').trim() === 'developer') {
      input[0] = cloneJson(captured.item);
    } else {
      input.unshift(cloneJson(captured.item));
    }
    body.input = input;
  }
  if (targetPrefixText(protocol, body) !== captured.text) {
    const err = new Error('modelselect proxy: cacheable prefix cannot be preserved for candidate');
    err.code = 'MODELSELECT_CACHE_PREFIX';
    throw err;
  }
  return body;
}

function requestContentEncoding(headers) {
  const raw = headers['content-encoding'];
  if (raw === undefined || raw === null || raw === '') return { kind: 'none' };
  const tokens = String(raw)
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && t !== 'identity');
  if (!tokens.length) return { kind: 'none' };
  if (tokens.length === 1 && GZIP_ENCODINGS.has(tokens[0])) return { kind: 'gzip' };
  return { kind: 'unsupported', encoding: tokens.join(', ') };
}

// Per-upstream-request abort signal: aborts with the downstream request and,
// for bounded (stateless) attempts, with the attempt timeout. Node >=20 has
// AbortSignal.timeout; AbortSignal.any exists from 20.3, so keep a manual
// fallback for the floor.
function abortSignalWithTimeout(parent, timeoutMs) {
  if (!timeoutMs || timeoutMs === Infinity) return parent;
  const timeout = AbortSignal.timeout(timeoutMs);
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([parent, timeout]);
  const controller = new AbortController();
  for (const signal of [parent, timeout]) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

// Our registered baseURL ends in /v1 and the driver appends the protocol
// path (e.g. /v1/chat/completions). Forward the path after that prefix so
// the upstream base (which also ends in /v1) receives the driver's choice.
function upstreamPath(incomingPathname) {
  if (incomingPathname === '/v1') return '/';
  if (incomingPathname.startsWith('/v1/')) return incomingPathname.slice(3);
  return incomingPathname;
}

function isPassthroughPath(pathname) {
  const p = String(pathname ?? '');
  if (p.includes('/embeddings')) return true;
  if (p.includes('/audio/speech')) return true;
  if (p.includes('/audio/transcriptions')) return true;
  if (p.includes('/images/')) return true;
  if (p.includes('/videos/')) return true;
  if (p.includes('/systemone')) return true;
  // Console partner route: the custom endpoint speaks its own wire contract,
  // so the proxy forwards it unchanged instead of applying Responses/chat
  // translation.
  if (p.includes('/inference/custom')) return true;
  return false;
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
 * cannot answer". The classification authority is the shared failover table
 * (`decideFailover`, core/failover.js) so the stateless proxy and the session
 * hooks cannot drift apart; this adapter only maps the decision onto the
 * `{ retry, latch, kind }` shape the walk consumes.
 *
 * The proxy retries broadly — including auth/permission failures, which may
 * belong to only one of the two providers — because the request must succeed
 * if ANY model in the chain can answer. Only a plainly malformed request (400
 * with no model/quota/protocol wording) is relayed untouched: another model
 * cannot fix the caller's payload.
 *
 * A 2xx body is inspected STRUCTURALLY only: a parsed error envelope, a
 * terminal refusal field/finish reason, or an SSE stream that ended without a
 * terminal event. A successful answer that merely mentions `content_filter`,
 * `"error": {` or `"refusal": null` in prose/code is a success and is relayed.
 */
function classifyStatelessFailure(status, bodyText, serverVersion) {
  const s = Number(status);
  const text = String(bodyText ?? '');
  if (Number.isFinite(s) && s >= 200 && s < 300) {
    const shape = inspectSuccessBody(text);
    if (shape.error !== null) {
      // An embedded error envelope is classified like a status-less failure
      // (the HTTP status lied about the outcome).
      return verdictFromDecision(
        null,
        decideFailover({ error: shape.error, bodyText: '', isFree: true, allowRetry: true, serverVersion }),
      );
    }
    // Structural refusal shapes only (never prose). On an explicit-capable
    // server (>=2.5.1) the shape IS the explicit result; below that floor it
    // is the inferred fallback.
    if (shape.refusal) {
      return {
        retry: true,
        latch: false,
        kind: 'refusal',
        refusalSource: explicitRefusalCapable(serverVersion) ? 'explicit' : 'inferred',
      };
    }
    if (shape.stream && !shape.terminal) return { retry: true, latch: false, kind: 'invalid-output' };
    return { retry: false, latch: false };
  }
  const decision = decideFailover({
    status: Number.isFinite(s) ? s : null,
    bodyText: failureHaystack(text),
    isFree: true,
    serverVersion,
    // Unknown upstream/model errors must never block execution: fail over to
    // the next candidate and report the cause clearly.
    allowRetry: true,
  });
  return verdictFromDecision(s, decision, text);
}

// Verdicts that never latch: a per-candidate/per-request signal, not a dead
// model (the shared table already returns `latch: null` for them).
const NON_LATCHING_KINDS = new Set([
  'catalog-miss',
  'protocol-mismatch',
  'refusal',
  'invalid-request',
  'invalid-output',
  'unknown',
  'transport',
]);

// A 403 becomes an auth latch only with positive credential/entitlement
// evidence. A permission/routing rejection ("included in your Go subscription,
// use the go provider") is not a dead key: another candidate can still answer
// it, and a repeated unclassified 403 stays non-latching.
const CREDENTIAL_AUTH_RE =
  /invalid[_\s-]?api[_\s-]?key|unauthori[sz]ed|authentication|credentials?|token (?:expired|invalid)|permission denied|access[_\s-]?denied|forbidden|insufficient (?:balance|credits?|funds)|subscription (?:required|inactive|expired)|not (?:included|entitled|available) (?:in|on|for) your (?:plan|subscription|account)/i;

const UPSTREAM_CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * Extract a safe machine code (`error.code`, `error.type`, `code`, `reason`)
 * from an upstream error body. Never returns prose or a message: those can
 * echo request content or credentials, while codes are the diagnosis safe to
 * carry in the synthetic envelope and the exclusion log.
 */
function upstreamErrorCode(bodyText) {
  const root = parseJsonObject(bodyText);
  if (!root) return null;
  const seen = new Set();
  const queue = [root];
  while (queue.length && seen.size < 8) {
    const cur = queue.shift();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    for (const key of ['code', 'type', 'reason', 'error', 'metadata']) {
      const v = cur[key];
      if (typeof v === 'string' && UPSTREAM_CODE_RE.test(v.trim()) && !/^\d+$/.test(v.trim())) {
        return v.trim();
      }
      if (v && typeof v === 'object' && ['error', 'metadata'].includes(key)) queue.push(v);
    }
  }
  return null;
}

/**
 * Map a shared decision onto the proxy verdict. The one proxy-specific rule:
 * the table treats 401 as `auth`; a 403 is the same class only when the body
 * carries credential evidence, otherwise it stays a retryable, non-latching
 * decision. The latch TTL travels with the verdict so the latch writer and the
 * exclusion log use one TTL truth.
 */
function verdictFromDecision(status, decision, haystack = '') {
  let kind = decision.kind;
  let latch = decision.latch;
  let retry = Boolean(decision.retry) || kind === 'auth';
  if (Number(status) === 403 && (kind === 'unknown' || kind === 'transport' || !NON_LATCHING_KINDS.has(kind))) {
    if (CREDENTIAL_AUTH_RE.test(String(haystack ?? ''))) {
      kind = 'auth';
      latch = { kind: 'auth', ttlMs: FREE_RATE_LIMIT_TTL_MS, perModel: true };
    }
    retry = true;
  }
  const verdict = { retry, latch: Boolean(latch), kind };
  if (kind === 'refusal' && (decision.refusalSource === 'explicit' || decision.refusalSource === 'inferred')) {
    verdict.refusalSource = decision.refusalSource;
  }
  if (latch) {
    verdict.ttlMs = latch.ttlMs;
    verdict.perModel = latch.perModel;
  }
  return verdict;
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(String(text ?? ''));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Structural refusal / error-envelope inspection of ONE parsed payload.
 * Deliberately ignores free text: only a non-null `error` envelope, a
 * non-null refusal field/part or a refusal finish reason counts.
 */
function inspectPayload(json) {
  if (!json || typeof json !== 'object') return null;
  const err = json.error;
  if (err !== null && err !== undefined && (typeof err === 'object' || typeof err === 'string')) {
    return { error: err };
  }
  if (json.refusal !== null && json.refusal !== undefined) return { refusal: true };
  if (String(json.type ?? '') === 'refusal') return { refusal: true };
  const choices = Array.isArray(json.choices) ? json.choices : [];
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object') continue;
    if (choice.finish_reason === 'content_filter' || choice.finish_reason === 'refusal') {
      return { refusal: true };
    }
    for (const holder of [choice.message, choice.delta]) {
      if (holder && typeof holder === 'object' && holder.refusal !== null && holder.refusal !== undefined) {
        return { refusal: true };
      }
    }
  }
  const output = Array.isArray(json.output) ? json.output : [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'refusal' || (item.refusal !== null && item.refusal !== undefined)) {
      return { refusal: true };
    }
    const content = Array.isArray(item.content) ? item.content : [];
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'refusal' || (part.refusal !== null && part.refusal !== undefined)) {
        return { refusal: true };
      }
    }
  }
  return null;
}

// A terminal event for whichever protocol the upstream speaks. A superset is
// fine: any of these markers means the stream reached its end.
function isTerminalPayload(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const type = String(obj.type ?? '');
  if (TERMINAL_RESPONSES_EVENTS.has(type)) return true;
  if (type === 'message_stop') return true;
  if (type === 'message_delta' && obj.delta && obj.delta.stop_reason != null) return true;
  const choices = Array.isArray(obj.choices) ? obj.choices : [];
  for (const choice of choices) {
    if (choice && choice.finish_reason != null) return true;
  }
  const candidates = Array.isArray(obj.candidates) ? obj.candidates : [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const reason = candidate.finishReason ?? candidate.finish_reason;
    if (reason && reason !== 'FINISH_REASON_UNSPECIFIED') return true;
  }
  return false;
}

function sseEventsTerminal(events) {
  for (const ev of events) {
    if (String(ev?.event ?? '').trim() === 'error') return true;
    const data = String(ev?.data ?? '').trim();
    if (!data) continue;
    // A bare [DONE] is not a terminal marker: a Chat decoder still needs a
    // choice with finish_reason, and a Responses decoder needs a terminal
    // event. Treating [DONE] alone as terminal relays a truncated 200.
    if (data === '[DONE]') continue;
    const obj = parseJsonObject(data);
    if (obj && isTerminalPayload(obj)) return true;
  }
  return false;
}

/**
 * Inspect a 2xx body structurally:
 * `{ error, refusal, stream, terminal }` where `error` is a non-null error
 * envelope to classify, `refusal` a structural refusal, `stream` whether the
 * body is SSE, and `terminal` whether that stream reached a terminal event.
 */
function inspectSuccessBody(text) {
  const raw = String(text ?? '');
  const json = parseJsonObject(raw);
  if (json) {
    const hit = inspectPayload(json);
    return { error: hit?.error ?? null, refusal: Boolean(hit?.refusal), stream: false, terminal: true };
  }
  // Only text that actually looks like SSE is held to the stream contract;
  // a plain-text answer that merely contains a blank line is a success.
  const firstField = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith(':'));
  if (!firstField || !/^(?:data|event):/.test(firstField)) {
    return { error: null, refusal: false, stream: false, terminal: true };
  }
  const { events } = rosetta.parseSSE(raw.replace(/\r\n/g, '\n') + '\n\n');
  if (!events.length) {
    // Plain (non-JSON, non-SSE) 2xx body: a success payload.
    return { error: null, refusal: false, stream: false, terminal: true };
  }
  let terminal = false;
  for (const ev of events) {
    if (String(ev.event ?? '').trim() === 'error') terminal = true;
    const data = String(ev.data ?? '').trim();
    if (!data) continue;
    if (data === '[DONE]') continue;
    const obj = parseJsonObject(data);
    if (!obj) continue;
    const hit = inspectPayload(obj);
    if (hit?.error !== undefined) return { error: hit.error, refusal: false, stream: true, terminal: true };
    if (hit?.refusal) return { error: null, refusal: true, stream: true, terminal: true };
    if (isTerminalPayload(obj)) terminal = true;
  }
  return { error: null, refusal: false, stream: true, terminal };
}

/**
 * Text the shared table may look at for a non-2xx failure. A parsed JSON body
 * is reduced to its error envelope; a null refusal field is dropped so the
 * structural refusal regex cannot read `"refusal": null` as a refusal. Only
 * genuine non-JSON error text keeps the prose compatibility fallback.
 */
function failureHaystack(text) {
  const raw = String(text ?? '');
  const json = parseJsonObject(raw);
  if (!json) return raw;
  if (json.error !== null && json.error !== undefined) return JSON.stringify({ error: json.error });
  return raw.replace(/"refusal"\s*:\s*null/gi, '');
}

// A failure that must never be relayed as a success: a 200 stream that died
// mid-answer becomes an explicit terminal error envelope.
function nonRelayableFailure() {
  const text = JSON.stringify({
    error: {
      message: TRUNCATED_STREAM_MESSAGE,
      type: 'provider.invalid-output',
      code: 'provider.invalid-output',
    },
  });
  return { status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(text), text };
}

// Retry-After: delta-seconds or an HTTP-date. Returns milliseconds, 0 when
// absent/unparseable.
function parseRetryAfter(value, now = Date.now()) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.max(0, Math.round(Number(raw) * 1000));
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - now) : 0;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve) => {
    if (!(ms > 0) || signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener?.('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

// Honor the upstream's Retry-After without outliving the walk deadline (or
// the downstream request).
async function waitForRetryAfter(headers, signal, deadline, now = Date.now) {
  const ms = parseRetryAfter(headers?.['retry-after'], now());
  if (!(ms > 0)) return;
  const remaining = deadline ? deadline - now() : ms;
  await sleepAbortable(Math.max(0, Math.min(ms, remaining)), signal);
}

async function collectUpstream(upstreamRes, maxBytes = MAX_UPSTREAM_BODY_BYTES) {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of upstreamRes.body || []) {
    const buf = Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) {
      // Stop reading at the cap: never buffer an unbounded body, never relay
      // a truncated one as success. Throwing out of the for-await closes the
      // iterator; an explicit cancel covers web ReadableStream bodies.
      const err = new Error(`upstream response body exceeded ${maxBytes} bytes`);
      err.code = 'UPSTREAM_BODY_TOO_LARGE';
      try {
        if (typeof upstreamRes.body?.cancel === 'function') await upstreamRes.body.cancel(err);
      } catch {
        // the iterator return path still closes it
      }
      throw err;
    }
    chunks.push(buf);
  }
  const body = Buffer.concat(chunks);
  return { status: upstreamRes.status, headers, body, text: body.toString('utf8') };
}

function relayBuffered(res, collected) {
  res.writeHead(collected.status, collected.headers);
  res.end(collected.body);
  return true;
}

// Write with backpressure, but never wait for a 'drain' a closed socket will
// not emit: resolve false when the downstream goes away.
function writeChunk(res, chunk) {
  return new Promise((resolve) => {
    if (res.destroyed || res.writableEnded) {
      resolve(false);
      return;
    }
    if (res.write(chunk)) {
      resolve(true);
      return;
    }
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve(!res.destroyed && !res.writableEnded);
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

// Protocol of the wire the driver chose, inferred from the incoming path.
function wireProtocolFromPath(pathname) {
  const p = String(pathname ?? '');
  if (p.includes('/messages')) return 'messages';
  if (p.includes('/responses')) return 'responses';
  if (p.includes('generateContent') || p.includes('/v1beta')) return 'google';
  return 'chat';
}

const TRUNCATED_STREAM_MESSAGE = 'upstream stream ended without a terminal event';

// Terminal marker for a chat-completions stream: OpenCode's OpenAI Chat decoder
// requires a choice carrying finish_reason. A trailing [DONE] alone is not
// enough -- it ends the stream as incomplete ("OpenAI Chat stream ended
// without finish_reason"), so the proxy must not treat it as a healthy end.
function isTerminalChatChunk(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const choices = Array.isArray(obj.choices) ? obj.choices : [];
  return choices.some((choice) => choice && choice.finish_reason != null);
}

function serializeChatEvent(event) {
  if (!event || typeof event !== 'object') return '';
  return `data: ${JSON.stringify(event)}\n\n`;
}

// A terminal error in the upstream's own protocol, appended when a stream
// ends without one. Without it a 200 stream that died mid-answer closes like a
// successful empty answer.
function truncatedStreamErrorEvent(protocol) {
  const p = String(protocol ?? 'chat');
  if (p === 'responses') {
    return rosetta.serializeResponsesEvent(
      rosetta.responsesErrorEvent(TRUNCATED_STREAM_MESSAGE, 'provider.invalid-output'),
    );
  }
  if (p === 'messages') {
    return `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'api_error', message: TRUNCATED_STREAM_MESSAGE } })}\n\n`;
  }
  if (p === 'google') {
    return `data: ${JSON.stringify({ error: { code: 500, message: TRUNCATED_STREAM_MESSAGE, status: 'INTERNAL' } })}\n\n`;
  }
  // The error envelope alone is invisible to an OpenAI Chat decoder: it needs
  // a choice with a finish_reason. Without one the host reports its own
  // "stream ended without finish_reason" instead of this wire defect.
  return `data: ${JSON.stringify({ error: { message: TRUNCATED_STREAM_MESSAGE, type: 'provider.invalid-output' } })}\n\n`
    + `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }] })}\n\n`
    + 'data: [DONE]\n\n';
}

// One SSE block that carries only [DONE] (plus optional event:/comment
// lines). It is not written immediately: a bare [DONE] is only terminal for
// some decoders, so it is re-emitted after a terminal payload, or replaced by
// the explicit truncation error.
function isDoneSseBlock(block) {
  const lines = String(block ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(':'));
  if (!lines.length) return false;
  let hasDone = false;
  for (const line of lines) {
    if (/^data:\s*\[DONE\]$/.test(line)) {
      hasDone = true;
      continue;
    }
    if (/^event:/.test(line)) continue;
    return false;
  }
  return hasDone;
}

function stripDoneBlocks(text) {
  const parts = String(text ?? '').split(/(\n\n)/);
  let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    const block = parts[i];
    const sep = parts[i + 1] ?? '';
    if (block && isDoneSseBlock(block)) continue;
    out += block + sep;
  }
  return out;
}

async function relayStreaming(res, upstreamRes, protocol, injectTerminal = true) {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  res.writeHead(upstreamRes.status, headers);
  const isSSE = String(headers['content-type'] ?? '').toLowerCase().includes('text/event-stream');
  // A non-SSE body has no stream contract to verify; an SSE stream must end
  // with a terminal event. Track it while relaying so healthy streams stay
  // byte-for-byte untouched.
  let terminal = !isSSE;
  const decoder = new TextDecoder();
  // Incomplete SSE tail, held until its block completes: a bare `[DONE]` is
  // only terminal for some decoders, so it must be inspected before it is
  // relayed, never after.
  let pending = '';
  let deferredDone = false;
  let sawTerminalPayload = false;
  const noteEvents = (events) => {
    for (const ev of events) {
      if (String(ev?.data ?? '').trim() === '[DONE]') {
        deferredDone = true;
        continue;
      }
      const obj = parseJsonObject(ev?.data);
      if (obj && isTerminalPayload(obj)) sawTerminalPayload = true;
    }
  };
  if (upstreamRes.body) {
    try {
      for await (const chunk of upstreamRes.body) {
        if (!isSSE) {
          if (!(await writeChunk(res, chunk))) break;
          continue;
        }
        pending = (pending + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
        const parsed = rosetta.parseSSE(pending);
        let complete = pending.slice(0, pending.length - parsed.rest.length);
        pending = parsed.rest;
        noteEvents(parsed.events);
        if (deferredDone) complete = stripDoneBlocks(complete);
        if (complete && !(await writeChunk(res, complete))) break;
        if (sawTerminalPayload) terminal = true;
      }
    } catch {
      // Downstream disappeared or the upstream was aborted: stop quietly.
    }
  }
  try {
    if (!res.writableEnded && !res.destroyed) {
      if (isSSE) {
        // An incomplete final block still counts: a truncated `[DONE]`
        // without a finish reason must not slip through as a healthy end.
        const tail = pending + decoder.decode();
        if (tail.trim()) {
          const parsed = rosetta.parseSSE(tail + '\n\n');
          noteEvents(parsed.events);
          const rest = deferredDone ? stripDoneBlocks(tail + '\n\n') : tail + '\n\n';
          if (rest) await writeChunk(res, rest);
        } else {
          decoder.decode();
        }
        if (sawTerminalPayload) terminal = true;
        if (deferredDone) {
          // The upstream said [DONE]: relay it only when it also produced a
          // terminal payload; otherwise it is a truncated answer and the
          // explicit protocol-shaped error is the only honest ending.
          if (injectTerminal) {
            await writeChunk(res, sawTerminalPayload ? 'data: [DONE]\n\n' : truncatedStreamErrorEvent(protocol));
          } else if (sawTerminalPayload) {
            await writeChunk(res, 'data: [DONE]\n\n');
          }
          deferredDone = false;
          terminal = true;
        }
      }
      if (!terminal && injectTerminal) await writeChunk(res, truncatedStreamErrorEvent(protocol));
      res.end();
    }
  } catch {
    // socket already gone
  }
}

async function* iterateBody(body, signal) {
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
      try {
        // On abort, cancel the source instead of only releasing the lock:
        // releaseLock leaves the upstream stream running.
        if (signal?.aborted) await reader.cancel();
        else reader.releaseLock();
      } catch {
        // already closed
      }
    }
    return;
  }
}

async function* parseUpstreamSSEStream(protocol, body, signal) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of iterateBody(body, signal)) {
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

async function relayTranslatedStreaming(res, upstreamRes, protocol, converter, signal, outputProtocol = 'responses') {
  const headers = {};
  upstreamRes.headers.forEach((v, k) => {
    if (SKIP_RESPONSE_HEADERS.has(String(k).toLowerCase())) return;
    headers[k] = v;
  });
  headers['content-type'] = 'text/event-stream; charset=utf-8';
  delete headers['content-length'];
  res.writeHead(upstreamRes.status, headers);
  // The output protocol is the one the HOST spoke (its wire path), not the
  // upstream's: a chat host must receive chat completions, a Responses host
  // Responses events.
  const chatOutput = outputProtocol === 'chat';

  // When request translation already fell back to llm-bridge, use llm-bridge
  // for the response stream too (buffered). This avoids using a rosetta
  // converter that was never created for this path.
  if (llmBridge.isBridgeConverter(converter)) {
    try {
      const collected = await collectUpstream(upstreamRes, MAX_UPSTREAM_BODY_BYTES);
      const body = await llmBridge.translateBufferedSSE(String(collected.text ?? ''), protocol, outputProtocol);
      if (body && String(body).trim()) {
        await writeChunk(res, body);
      } else {
        const message = 'stream translation failed (llm-bridge: empty stream translation)';
        if (chatOutput) {
          await writeChunk(res, `data: ${JSON.stringify({ error: { message, type: 'modelselect_proxy_error' } })}\n\n` + `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }] })}\n\n` + 'data: [DONE]\n\n');
        } else {
          await writeChunk(res, rosetta.serializeResponsesEvent(rosetta.responsesErrorEvent(message)));
        }
      }
    } catch (err) {
      const message = `stream translation failed (${err?.message ?? err})`;
      if (chatOutput) {
        await writeChunk(res, `data: ${JSON.stringify({ error: { message, type: 'modelselect_proxy_error' } })}\n\n` + `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }] })}\n\n` + 'data: [DONE]\n\n');
      } else {
        await writeChunk(res, rosetta.serializeResponsesEvent(rosetta.responsesErrorEvent(message)));
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
    return;
  }

  const writeEvent = async (event) => {
    if (res.destroyed || res.writableEnded) return false;
    const sse = chatOutput ? serializeChatEvent(event) : rosetta.serializeResponsesEvent(event);
    if (!sse) return true;
    return writeChunk(res, sse);
  };
  let terminal = false;
  try {
    const upstreamEvents = parseUpstreamSSEStream(protocol, upstreamRes.body, signal);
    for await (const outEvent of rosetta.translateStream(protocol, converter, upstreamEvents)) {
      // Client disconnected: stop consuming upstream instead of translating
      // into a closed socket.
      if (res.destroyed || res.writableEnded) break;
      if (chatOutput
        ? isTerminalChatChunk(outEvent) || (outEvent && outEvent.error != null)
        : TERMINAL_RESPONSES_EVENTS.has(String(outEvent?.type ?? ''))) {
        terminal = true;
      }
      await writeEvent(outEvent);
    }
    // A stream that ends without a terminal event is a failure, not an empty
    // answer: say so instead of closing a 200 that looks successful.
    if (!terminal) {
      if (chatOutput) await writeChunk(res, truncatedStreamErrorEvent('chat'));
      else await writeEvent(rosetta.responsesErrorEvent(TRUNCATED_STREAM_MESSAGE));
    } else if (chatOutput) {
      await writeChunk(res, 'data: [DONE]\n\n');
    }
  } catch (err) {
    const message = `stream translation failed (${err?.message ?? err})`;
    if (chatOutput) {
      await writeChunk(
        res,
        `data: ${JSON.stringify({ error: { message, type: 'modelselect_proxy_error' } })}\n\n`
          + `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }] })}\n\n`
          + 'data: [DONE]\n\n',
      );
    } else {
      await writeEvent(rosetta.responsesErrorEvent(message));
    }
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

async function translateBufferedResponseBridge(collected, protocol, outputProtocol = 'responses') {
  const ct = String(collected?.headers?.['content-type'] ?? '').toLowerCase();
  const isSSE = ct.includes('text/event-stream');
  if (isSSE) {
    const body = await llmBridge.translateBufferedSSE(String(collected.text ?? ''), protocol, outputProtocol);
    return {
      status: collected.status,
      headers: { ...collected.headers, 'content-type': 'text/event-stream; charset=utf-8' },
      body: Buffer.from(body),
      text: body,
    };
  }
  const json = await llmBridge.translateBufferedJSONResponse(String(collected.text ?? ''), protocol, outputProtocol);
  const body = Buffer.from(JSON.stringify(json));
  return {
    status: collected.status,
    headers: { ...collected.headers, 'content-type': 'application/json; charset=utf-8' },
    body,
    text: body.toString('utf8'),
  };
}

async function translateBufferedResponseRosetta(collected, protocol, converter, outputProtocol = 'responses') {
  if (collected.status >= 400) return upstreamErrorEnvelope(collected);
  const ct = String(collected?.headers?.['content-type'] ?? '').toLowerCase();
  const isSSE = ct.includes('text/event-stream');
  const chatOutput = outputProtocol === 'chat';
  if (isSSE) {
    // Parse buffered SSE, feed through converter, re-serialize in the host's
    // protocol (Responses by default, chat when the host spoke chat).
    const events = [];
    const parsed = rosetta.parseSSE(String(collected.text ?? '') + '\n\n');
    // A buffered stream that ended without a terminal event is a failure, not
    // an empty answer: never translate a partial stream into a clean 200.
    if (!sseEventsTerminal(parsed.events)) {
      const err = new Error('upstream stream ended without a terminal event');
      err.code = 'ROSETTA_INVALID_RESPONSE';
      throw err;
    }
    for (const ev of parsed.events) {
      const obj = rosetta.parseUpstreamSSEEvent(protocol, ev);
      if (obj) events.push(obj);
    }
    async function* gen() { for (const e of events) yield e; }
    const outEvents = [];
    for await (const outEvent of rosetta.translateStream(protocol, converter, gen())) outEvents.push(outEvent);
    let body;
    if (chatOutput) {
      // The host's chat decoder needs a finish_reason; a converted stream that
      // never carried one is reported as an explicit error, not a silent end.
      // An error envelope alone is not terminal for a Chat decoder: it must
      // also see a choice with finish_reason or it reports its own error.
      if (!outEvents.some((event) => isTerminalChatChunk(event))) {
        outEvents.push({ error: { message: TRUNCATED_STREAM_MESSAGE, type: 'provider.invalid-output' } });
        outEvents.push({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }] });
      }
      body = outEvents.map(serializeChatEvent).join('') + 'data: [DONE]\n\n';
    } else {
      body = outEvents.map(rosetta.serializeResponsesEvent).join('');
    }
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

async function translateBufferedResponse(collected, protocol, converter, outputProtocol = 'responses') {
  if (collected.status >= 400) return upstreamErrorEnvelope(collected);
  // Bridge marker means request already fell back to llm-bridge; use bridge
  // directly (marker is not a rosetta converter).
  if (llmBridge.isBridgeConverter(converter)) {
    return await translateBufferedResponseBridge(collected, protocol, outputProtocol);
  }
  try {
    return await translateBufferedResponseRosetta(collected, protocol, converter, outputProtocol);
  } catch (rosettaErr) {
    const code = String(rosettaErr?.code ?? '');
    if (code === 'ROSETTA_UNSUPPORTED_FEATURE' || code === 'ROSETTA_EMPTY_REQUEST' || code === 'ROSETTA_UNSUPPORTED_PROTOCOL') {
      throw rosettaErr;
    }
    try {
      return await translateBufferedResponseBridge(collected, protocol, outputProtocol);
    } catch {
      throw rosettaErr;
    }
  }
}

/**
 * Start the proxy. `getUpstream(providerID)` returns
 * `{ baseURL, headers } | null`; `getToken(providerID, endpointPath)` returns
 * the bearer token for that provider and route ('' when none — the request
 * then goes out without one, same as today). The endpoint path lets a
 * console custom route authenticate with the console credential instead of
 * the partner's own key.
 * Resolves `{ port, close }`. The listening socket is unref'd so unit
 * tests don't hang on exit; the OpenCode host stays alive on its own.
 */
async function startProxy({
  getUpstream,
  getToken,
  resolveFallback,
  isVirtualModel,
  onStatelessFailure,
  cacheDir = '',
  rateLimitRetryBudgetMs = DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS,
  verbose,
  maxRequestBodyBytes = MAX_BODY_BYTES,
  maxUpstreamBodyBytes = MAX_UPSTREAM_BODY_BYTES,
  upstreamAttemptTimeoutMs = UPSTREAM_ATTEMPT_TIMEOUT_MS,
  statelessWalkDeadlineMs = STATELESS_WALK_DEADLINE_MS,
  statelessAttemptFloorMs = 5000,
  opencodeVersion = '',
  clock = () => Date.now(),
} = {}) {
  // virtualId -> the upstream that answered last time. A stateless call
  // (warming, title, compaction) starts from it instead of re-walking the
  // whole ranked chain; a failure falls back to the chain from the start.
  const lastStatelessRef = new Map();
  // virtualId -> Map(ref, until): candidates abandoned by a transport/timeout
  // abort are excluded from the primary walk for a short window (they stay in
  // the deferred tail, never first). Strictly separate from quota/429 latches:
  // no file, no hours, no rate-limit verdict ever writes here.
  const slowStatelessRef = new Map();
  const slowRefFresh = (virtualId, ref, now = clock()) => {
    const refs = slowStatelessRef.get(virtualId);
    const until = refs && refs.get(ref);
    if (!until) return false;
    if (until <= now) {
      refs.delete(ref);
      return false;
    }
    return true;
  };
  const noteSlowRef = (virtualId, ref, now = clock()) => {
    if (!virtualId || !ref) return;
    let refs = slowStatelessRef.get(virtualId);
    if (!refs) {
      refs = new Map();
      slowStatelessRef.set(virtualId, refs);
    }
    refs.set(ref, now + SLOW_STATELESS_REF_TTL_MS);
  };
  // Exclude recently-timed-out refs from the primary walk rather than merely
  // reordering them: the primary budget is divided over fresh candidates only,
  // so a hung model cannot eat the host's deadline ahead of healthy ones.
  const splitBySlow = (virtualId, chain, now = clock()) => {
    const primary = [];
    const deferred = [];
    for (const c of chain) {
      const ref = c && c.providerID && c.id ? `${c.providerID}/${c.id}` : '';
      (ref && slowRefFresh(virtualId, ref, now) ? deferred : primary).push(c);
    }
    return { primary, deferred };
  };
  // Never log a body snippet: only the status, verdict and body length.
  // Structural details (verdict fields + parsed error type/code) may be
  // appended, but never body text or tokens.
  const logCandidate = (virtualId, providerID, model, status, text, verdict) => {
    if (!verbose) return;
    const length = Buffer.byteLength(String(text ?? ''), 'utf8');
    const outcome = verdict && verdict.retry
      ? `retry${verdict.kind ? ' ' + verdict.kind : ''}`
      : 'terminal';
    const details = [];
    if (verdict && typeof verdict === 'object') {
      if (verdict.kind) details.push(`kind=${verdict.kind}`);
      details.push(`latch=${verdict.latch ? 'yes' : 'no'}`);
      if (verdict.latch) {
        if (verdict.ttlMs != null) details.push(`ttlMs=${verdict.ttlMs}`);
        if (verdict.perModel != null) details.push(`perModel=${verdict.perModel ? 'yes' : 'no'}`);
      }
      if (verdict.refusalSource) details.push(`refusalSource=${verdict.refusalSource}`);
    }
    // Structural error type/code only — never the message text.
    try {
      const json = JSON.parse(String(text ?? ''));
      const err = json && typeof json === 'object' ? json.error : null;
      if (err && typeof err === 'object') {
        if (err.type != null) details.push(`errType=${err.type}`);
        if (err.code != null) details.push(`errCode=${err.code}`);
      }
    } catch {
      // non-JSON body: nothing structural to report
    }
    const suffix = details.length ? ` | ${details.join(' ')}` : '';
    console.log(
      `[modelselect] stateless ${virtualId}: ${providerID}/${model} -> ${status} ${outcome} · ${length}b${suffix}`,
    );
  };
  const server = http.createServer(async (req, res) => {
    // One abort controller per downstream request. Upstream attempts derive
    // from it, so a client disconnect cancels the in-flight fetch and body.
    const downstreamAbort = new AbortController();
    const abortDownstream = () => {
      if (downstreamAbort.signal.aborted) return;
      const reason = new Error('downstream client closed');
      reason.code = 'DOWNSTREAM_CLOSED';
      downstreamAbort.abort(reason);
    };
    // A normal end fires 'close' too; only a premature close means the
    // caller is gone.
    res.on('close', () => {
      if (!res.writableEnded) abortDownstream();
    });
    req.on('error', abortDownstream);
    try {
      const raw = await readBody(req, maxRequestBodyBytes);
      const encoding = requestContentEncoding(req.headers);
      if (encoding.kind === 'unsupported') {
        sendJson(res, 400, {
          error: {
            message: `modelselect proxy: unsupported request content-encoding '${encoding.encoding}'`,
            type: 'modelselect_request_encoding',
            code: 'modelselect_request_encoding',
          },
        });
        return;
      }
      // Decode before inspection or rewriting. A body that cannot be decoded
      // is an explicit request error: it is never forwarded (possibly
      // corrupt) and no candidate can fix it, because the model identity
      // lives inside the undecodable bytes. The output is capped like the
      // compressed input, so a decompression bomb is rejected, not buffered.
      let bodyBytes = raw;
      const wasGzip = encoding.kind === 'gzip' && raw.length > 0;
      if (wasGzip) {
        try {
          bodyBytes = await gunzip(raw, { maxOutputLength: maxRequestBodyBytes });
        } catch (err) {
          const reason = err?.code === 'ERR_BUFFER_TOO_LARGE'
            ? `decompressed body exceeds ${maxRequestBodyBytes} bytes`
            : (err?.message ?? err);
          sendJson(res, 400, {
            error: {
              message: `modelselect proxy: cannot decode gzip request body (${reason})`,
              type: 'modelselect_request_decode',
              code: 'modelselect_request_decode',
            },
          });
          return;
        }
      }
      const inUrl = new URL(req.url || '/', 'http://127.0.0.1');
      // The protocol the HOST spoke to reach this proxy: its wire path decides
      // the response shape it can decode (a chat host cannot consume Responses
      // events, and vice versa).
      const hostProtocol = wireProtocolFromPath(inUrl.pathname);
      const stampedProvider = String(req.headers[HEADER_PROVIDER] ?? '').trim();
      const stampedModel = String(req.headers[HEADER_MODEL] ?? '').trim();
      const stampedEndpoint = String(req.headers[HEADER_ENDPOINT] ?? '').trim();
      const stampedEndpointPath = safeEndpointBasePath(req.headers[HEADER_ENDPOINT_PATH]);
      const stampedProtocol = String(req.headers[HEADER_PROTOCOL] ?? '').trim();
      const stampedVirtual = String(req.headers[HEADER_VIRTUAL] ?? '').trim();
      let parsedBody = null;
      if (bodyBytes.length) {
        try {
          parsedBody = JSON.parse(bodyBytes.toString('utf8'));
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
      const passthrough = isPassthroughPath(inUrl.pathname);
      if (stateless) {
        virtualId = parsedBody && typeof parsedBody.model === 'string' ? parsedBody.model : '';
        if (!virtualId) {
          const hdr = String(req.headers[HEADER_VIRTUAL] ?? '').trim();
          if (hdr) virtualId = hdr;
        }
        if (!virtualId) {
          const m = String(inUrl.pathname).match(/\/(auto-[a-z-]+)(?:\/|$)/i);
          if (m) virtualId = m[1];
        }
        if (!resolveFallback || !isVirtualModel || !isVirtualModel(virtualId)) {
          sendJson(res, 400, {
            error: { message: 'modelselect proxy: missing routing headers (not a virtual request?)' },
          });
          return;
        }
      }
      const tried = [];
      // Refs abandoned by a transport/timeout abort in THIS request. Rate-limit
      // retry additions must never re-add them.
      const timedOutThisRequest = new Set();
      let lastFailure = null;
      let lastFailureProtocol = null;
      let lastFailureConverter = null;
      let attempts = stateless ? STATELESS_ATTEMPTS_GUARD : 1;
      // Stateless calls resolve the ranked chain ONCE and walk it in order;
      // `statelessAt` is the cursor and `statelessPrimaryLen` is the boundary
      // between fresh (primary) and recently-timed-out (deferred) candidates.
      // Legacy resolvers that return a bare pick (no `chain`) are treated as a
      // one-element chain.
      let statelessChain = null;
      let statelessPrimaryLen = 0;
      let statelessAt = 0;
      let stickyFirst = '';
      // Set when a failure wrote a GLOBAL latch (shared 429 backoff): the
      // chain was resolved before it, so the next iteration re-consults the
      // resolver (which reads availability) instead of trusting a stale list.
      let reconsultLatch = false;
      const originalParsedBody = parsedBody && typeof parsedBody === 'object' ? JSON.parse(JSON.stringify(parsedBody)) : null;
      // Capture the cacheable developer prefix once, from the pre-rewrite
      // snapshot, so every failover attempt below restores the same prefix.
      const cachePrefix = captureCachePrefix(originalParsedBody, opencodeVersion);
      const isRosettaRequest = stampedVirtual === 'auto-rosetta' || (stateless && virtualId === 'auto-rosetta');
      // Overall bound for one stateless failover walk. The attempt guard
      // (STATELESS_ATTEMPTS_GUARD) keeps its existing meaning; the deadline
      // only stops a walk whose attempts are each slow.
      let walkDeadline = stateless ? clock() + statelessWalkDeadlineMs : 0;
      let rateLimitRetried = false;
      // On stateless chain exhaustion, wait out fresh rate-limit windows in
      // expiry order (bounded by the total sleep budget) and retry ONLY the
      // concrete trigger refs named in their latch details. One round per
      // request so a still-limited ref cannot loop forever.
      const extendStatelessRateLimitRetry = async () => {
        if (rateLimitRetried || !cacheDir || !(rateLimitRetryBudgetMs > 0) || downstreamAbort.signal.aborted) {
          return false;
        }
        rateLimitRetried = true;
        const { refs, sleptMs } = await waitAndPlanRateLimitRetries(cacheDir, {
          budgetMs: rateLimitRetryBudgetMs,
          now: clock(),
          signal: downstreamAbort.signal,
        });
        if (!refs.length) return false;
        if (verbose) {
          console.log(`[modelselect] stateless ${virtualId}: rate-limit wait ${sleptMs}ms → retry ${refs.join(', ')}`);
        }
        // The wait consumed real time: give the retried attempts a fresh walk
        // budget instead of tripping the original deadline immediately.
        walkDeadline = clock() + statelessWalkDeadlineMs;
        const additions = [];
        for (const ref of refs) {
          // A ref that timed out in this request is hung, not rate-limited:
          // never re-add it from the rate-limit trigger list.
          if (timedOutThisRequest.has(ref)) continue;
          const idx = tried.indexOf(ref);
          if (idx >= 0) tried.splice(idx, 1);
          const existing = statelessChain.find(
            (c) => c && c.providerID && c.id && `${c.providerID}/${c.id}` === ref,
          );
          if (existing) additions.push(existing);
          else {
            const slash = ref.indexOf('/');
            if (slash > 0) {
              additions.push({ providerID: ref.slice(0, slash), id: ref.slice(slash + 1), endpointPath: null });
            }
          }
        }
        if (!additions.length) return false;
        const rebuilt = statelessChain.concat(additions);
        const split = splitBySlow(virtualId, rebuilt, clock());
        statelessChain = split.primary.concat(split.deferred);
        statelessPrimaryLen = split.primary.length;
        statelessAt = 0;
        attempts = Math.min(statelessChain.length, STATELESS_ATTEMPTS_GUARD);
        return true;
      };
      // One outer pass per bounded rate-limit wait: when the inner walk
      // exhausts, extend it with the trigger refs in expiry order and run the
      // inner walk again (guarded by `rateLimitRetried`).
      for (;;) {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (stateless && clock() + 25 >= walkDeadline) break;
        if (stateless && reconsultLatch && statelessChain) {
          reconsultLatch = false;
          // A global latch just changed availability for the whole chain:
          // ask the resolver again so the remaining walk sees it. Best-effort
          // and fail-open (the ranked chain stays authoritative).
          try {
            const resolved = await resolveFallback({ virtualId, body: originalParsedBody || parsedBody, pathname: inUrl.pathname, tried });
            const fresh = Array.isArray(resolved?.chain)
              ? resolved.chain.filter((c) => c && c.providerID && c.id)
              : [];
            if (fresh.length) {
              const allowed = new Set(fresh.map((c) => `${c.providerID}/${c.id}`));
              const kept = statelessChain.filter((c) => allowed.has(`${c.providerID}/${c.id}`));
              const extra = fresh.filter(
                (c) => !kept.some((k) => k.providerID === c.providerID && k.id === c.id),
              );
              const rebuilt = kept.concat(extra);
              const split = splitBySlow(virtualId, rebuilt, clock());
              statelessChain = split.primary.concat(split.deferred);
              statelessPrimaryLen = split.primary.length;
              statelessAt = 0;
              attempts = Math.min(statelessChain.length, STATELESS_ATTEMPTS_GUARD);
              if (verbose) {
                console.log(`[modelselect] stateless ${virtualId}: global latch re-consulted, chain=${statelessChain.length}`);
              }
            }
          } catch {
            // keep walking the established chain
          }
        }
        let providerID = stampedProvider;
        let model = stampedModel;
        let endpoint = stampedEndpoint;
        let endpointBasePath = stampedEndpointPath;
        let protocol = stampedProtocol;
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
            // Exclude recently timed-out refs from the primary walk; they
            // remain in the deferred tail. The bound comes from the chain
            // itself, capped by the guard.
            const split = splitBySlow(virtualId, statelessChain, clock());
            statelessChain = split.primary.concat(split.deferred);
            statelessPrimaryLen = split.primary.length;
            attempts = Math.min(statelessChain.length, STATELESS_ATTEMPTS_GUARD);
            statelessAt = 0;
            // Start from the upstream that answered last time when it is
            // still in the chain and not recently timed out; the first
            // failure drops back to the original order (the while below
            // starts at index 0).
            const last = lastStatelessRef.get(virtualId) || '';
            stickyFirst = last
              && !slowRefFresh(virtualId, last, clock())
              && statelessChain.some((c) => c && c.providerID && c.id && `${c.providerID}/${c.id}` === last)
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
          protocol = String(pick.protocol ?? '').trim();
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
        // For auto-rosetta, an unknown route means the upstream default (chat).
        // `custom` is a route, not a protocol: the declared wire protocol (when
        // stamped) decides translation even on `/inference/custom/<conn_id>`.
        const routeProtocol = endpoint && endpoint !== 'custom'
          ? endpoint
          : (isRosettaRequest ? 'chat' : 'responses');
        const targetProtocol = rosetta.normalizeTargetProtocol(protocol || routeProtocol);
        // A chat-speaking host forwarding to a chat upstream needs no
        // translation at all: the request is already chat and the upstream
        // answer is already the shape its decoder speaks. Translating that
        // response to Responses (the old behavior) ended every attempt as
        // "OpenAI Chat stream ended without finish_reason". Only a chat BODY
        // on the chat wire is identity; a chat-shaped body on a Responses
        // wire still converts to Responses.
        const sourceIsChat = Boolean(originalParsedBody) && rosetta.sourceShape(originalParsedBody) === 'chat';
        const identityChat = hostProtocol === 'chat' && targetProtocol === 'chat' && sourceIsChat;
        // `decisions`/`systemone` (and an undeclared `custom` route) are
        // passthrough-only wire contracts. A custom route WITH a declared
        // translatable protocol (e.g. `chat`) translates normally.
        const protocolPassthrough = targetProtocol === 'decisions' ||
          targetProtocol === 'systemone' || targetProtocol === 'custom';
        const translate = isRosettaRequest && targetProtocol !== 'responses' && !identityChat && !passthrough && !protocolPassthrough;
        // JSON bodies travel as text (they are rewritten); anything else is
        // forwarded as bytes so a decoded binary body is never mangled by a
        // utf8 round-trip.
        let out = bodyBytes.length ? (parsedBody === null ? bodyBytes : bodyBytes.toString('utf8')) : '';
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
            let translated;
            let usedBridgeRequest = false;
            try {
              translated = rosetta.translateRequest(targetProtocol, reqForTranslate);
            } catch (rosettaErr) {
              // Rosetta is primary. On translation failure, try llm-bridge for
              // the same operation. Do not bypass deliberate Rosetta safety
              // rejections (unsupported feature / empty request / unsupported
              // protocol); preserve original error if both fail.
              const code = String(rosettaErr?.code ?? '');
              if (code === 'ROSETTA_UNSUPPORTED_FEATURE' || code === 'ROSETTA_EMPTY_REQUEST' || code === 'ROSETTA_UNSUPPORTED_PROTOCOL') {
                throw rosettaErr;
              }
              try {
                translated = llmBridge.translateRequest(targetProtocol, reqForTranslate);
                usedBridgeRequest = true;
              } catch {
                throw rosettaErr;
              }
            }
            // Keep a rosetta response converter when available so response
            // translation can still use rosetta; if rosetta response/stream
            // translation fails later, buffered paths fall back to llm-bridge.
            if (usedBridgeRequest) {
              let rosettaResponseConverter = null;
              try { rosettaResponseConverter = rosetta.createConverter(targetProtocol); } catch {}
              rosettaConverter = rosettaResponseConverter || llmBridge.makeBridgeConverter(targetProtocol, hostProtocol);
            } else {
              rosettaConverter = translated.converter;
            }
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
            // A target protocol that cannot represent this request is a
            // per-candidate failure: another candidate speaks another
            // protocol and may accept the same history. A malformed or empty
            // request is not (no candidate fixes it) and stays terminal.
            const candidateSpecific = err?.code === 'ROSETTA_UNSUPPORTED_FEATURE';
            if (!stateless && candidateSpecific) {
              // Return the same stamped, retryable envelope the upstream-error
              // path uses so modelselect's retry hook moves the session to the
              // next chain candidate instead of surfacing a terminal provider
              // error. Never latch: this says nothing about the model's quota.
              sendJson(res, 503, {
                error: {
                  message: `${msg}; failing over inside proxy`,
                  type: 'modelselect_translation_retry',
                  code: 'modelselect_translation_retry',
                  modelselect_kind: 'invalid-request',
                },
              });
              return;
            }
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
          } else if (out && !parsedBody) {
            const ct = String(req.headers['content-type'] ?? '').toLowerCase();
            if (ct.includes('multipart/form-data')) {
              const wasBuffer = Buffer.isBuffer(out);
              const str = wasBuffer ? out.toString('latin1') : String(out);
              const rewritten = str.replace(
                /(name=["']?model["']?[\s\S]*?\r?\n\r?\n)([^\r\n]+)/i,
                (_m, prefix) => prefix + String(model),
              );
              out = wasBuffer ? Buffer.from(rewritten, 'latin1') : rewritten;
            }
          }
        }
        // Response direction: the HOST's protocol decides the shape it can
        // decode. A chat host gets the upstream answer converted back to chat
        // completions; a Responses host keeps the existing target->Responses
        // converter. If request translation already fell back to llm-bridge,
        // keep the bridge marker so response/stream fallback uses it too.
        const responseConverter = llmBridge.isBridgeConverter(rosettaConverter)
          ? rosettaConverter
          : (hostProtocol === 'chat'
            ? rosetta.chatResponseConverter(targetProtocol)
            : rosettaConverter);
        if (cachePrefix) {
          try {
            if (translate) {
              if (out && typeof out === 'string') {
                const translated = JSON.parse(out);
                restoreCachePrefix(targetProtocol, translated, cachePrefix);
                out = JSON.stringify(translated);
              }
            } else if (parsedBody && typeof parsedBody === 'object') {
              restoreCachePrefix('responses', parsedBody, cachePrefix);
              out = JSON.stringify(parsedBody);
            }
          } catch (err) {
            if (err && err.code === 'MODELSELECT_CACHE_PREFIX') {
              const msg = `modelselect proxy: cacheable prefix cannot be preserved (${providerID}/${model})`;
              if (!stateless) { sendJson(res, 502, { error: { message: msg, code: err.code } }); return; }
              lastFailure = {
                status: 502,
                headers: { 'content-type': 'application/json' },
                body: Buffer.from(JSON.stringify({ error: { message: msg, code: err.code } })),
                text: msg,
              };
              continue;
            }
            throw err;
          }
        }
        let upstreamBase = endpointBasePath
          ? `${new URL(up.baseURL).origin}${endpointBasePath}`
          : String(up.baseURL).replace(/\/+$/, '');
        let targetPath = upstreamPath(inUrl.pathname);
        let targetSearch = inUrl.search;
        if (translate) {
          const tp = rosetta.targetUpstreamPath(targetProtocol, { model, stream: requestStream });
          // tp may include query (e.g. ?alt=sse) for google streaming, and is
          // null for passthrough-only protocols (keep the incoming path).
          if (tp) {
            const qIdx = tp.indexOf('?');
            if (qIdx >= 0) {
              targetPath = tp.slice(0, qIdx);
              targetSearch = tp.slice(qIdx);
            } else {
              targetPath = tp;
              targetSearch = '';
            }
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
        // Caller headers first, then the captured provider headers: an
        // inbound header must never clobber the provider's own auth/config.
        // Credential-shaped inbound headers (authorization, cookies, api
        // keys, tokens) are dropped; the upstream authenticates with its own.
        for (const [k, v] of Object.entries(req.headers || {})) {
          const lk = String(k).toLowerCase();
          if (SKIP_REQUEST_HEADERS.has(lk) || isCredentialHeader(lk) || v === undefined) continue;
          headers[lk] = v;
        }
        for (const [k, v] of Object.entries(up.headers || {})) {
          if (v !== undefined) headers[String(k).toLowerCase()] = v;
        }
        if (!headers.authorization) {
          const token = getToken ? getToken(providerID, endpointBasePath) : '';
          if (token) headers.authorization = `Bearer ${token}`;
        }
        const method = String(req.method || 'POST').toUpperCase();
        const hasBody = out.length > 0 && method !== 'GET' && method !== 'HEAD';
        let outgoingBody = out;
        if (hasBody) {
          headers['content-type'] = headers['content-type'] || 'application/json';
          let bodyBuffer = Buffer.isBuffer(out) ? out : Buffer.from(out);
          if (wasGzip) {
            // Keep the encoding contract consistent: the forwarded body is
            // gzip again and the header/length describe exactly those bytes.
            try {
              bodyBuffer = await gzip(bodyBuffer);
              headers['content-encoding'] = 'gzip';
            } catch (err) {
              const msg = `modelselect proxy: cannot encode gzip request body (${err?.message ?? err})`;
              if (!stateless) {
                sendJson(res, 500, { error: { message: msg } });
                return;
              }
              lastFailure = {
                status: 500,
                headers: { 'content-type': 'application/json' },
                body: Buffer.from(JSON.stringify({ error: { message: msg } })),
                text: msg,
              };
              continue;
            }
          }
          outgoingBody = bodyBuffer;
          headers['content-length'] = String(bodyBuffer.length);
        } else {
          delete headers['content-length'];
          delete headers['content-type'];
          delete headers['content-encoding'];
        }
        if (verbose) {
          console.log(`[modelselect] proxy → ${providerID}/${model} (${method} ${new URL(target).pathname})`);
        }
        // Per-upstream-request signal: linked to the downstream request and,
        // for a stateless attempt, bounded by the attempt timeout / walk
        // deadline.
        // Fair-share the remaining walk budget over the candidates still
        // untried: a hung early model must not consume the whole host budget
        // before a healthy later candidate gets a chance to answer.
        const remainingMs = Math.max(1, walkDeadline - clock());
        const inPrimary = statelessAt < statelessPrimaryLen;
        // Fresh-candidate-only fair share: while walking the primary pass,
        // deferred (recently-timed-out) candidates do not dilute the budget.
        const remainingCandidates = statelessChain
          ? Math.max(1, inPrimary ? statelessPrimaryLen - statelessAt : statelessChain.length - statelessAt)
          : 1;
        // The per-attempt ceiling still wins over the floor, so an explicit
        // low upstreamAttemptTimeoutMs override stays authoritative; with the
        // production defaults (60s ceiling, 5s floor) this is exactly
        // max(5000, min(60000, floor(remainingMs / remainingCandidates))).
        const attemptBudgetMs = stateless
          ? Math.min(
              upstreamAttemptTimeoutMs,
              Math.max(statelessAttemptFloorMs, Math.floor(remainingMs / remainingCandidates)),
            )
          : 0;
        const attemptSignal = abortSignalWithTimeout(downstreamAbort.signal, attemptBudgetMs);
        let upstreamRes;
        try {
          upstreamRes = await fetch(target, {
            method,
            headers,
            body: hasBody ? outgoingBody : undefined,
            signal: attemptSignal,
          });
        } catch (err) {
          // The caller went away: nothing can be answered, and no other
          // candidate should be tried on its behalf.
          if (downstreamAbort.signal.aborted) return;
          if (!stateless) throw err;
          // A timed-out attempt is a hung candidate, not a transient error:
          // remember it briefly so the next stateless call does not start on
          // it again.
          if (attemptSignal.aborted && !downstreamAbort.signal.aborted) {
            const ref = `${providerID}/${model}`;
            noteSlowRef(virtualId, ref, clock());
            timedOutThisRequest.add(ref);
          }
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
              collected = await collectUpstream(upstreamRes, maxUpstreamBodyBytes);
            } catch (err) {
              if (attemptSignal.aborted && !downstreamAbort.signal.aborted) {
                const ref = `${providerID}/${model}`;
                noteSlowRef(virtualId, ref, clock());
                timedOutThisRequest.add(ref);
              }
              lastFailure = {
                status: 502,
                headers: { 'content-type': 'application/json' },
                body: Buffer.from(JSON.stringify({ error: { message: `modelselect proxy: ${err?.message ?? err}` } })),
                text: `stream failure: ${err?.message ?? err}`,
              };
              continue;
            }
            const verdict = classifyStatelessFailure(collected.status, collected.text, opencodeVersion);
            logCandidate(virtualId, providerID, model, collected.status, collected.text, verdict);
            if (verdict.retry) {
              if (verdict.kind === 'invalid-output') {
                // Never relay a truncated stream: keep an explicit terminal
                // error as the last failure instead of partial content.
                lastFailure = nonRelayableFailure();
                lastFailureProtocol = null;
                lastFailureConverter = null;
              } else {
                lastFailure = collected; // keep raw; will be translated if terminal
                lastFailureProtocol = targetProtocol;
                lastFailureConverter = rosettaConverter;
              }
              if (verdict.latch && onStatelessFailure) {
                try {
                  await onStatelessFailure({
                    virtualId,
                    providerID,
                    model,
                    status: collected.status,
                    bodyText: collected.text,
                    kind: verdict.kind,
                    ttlMs: verdict.ttlMs,
                    perModel: verdict.perModel,
                  });
                  reconsultLatch = verdict.perModel === false;
                } catch {}
              }
              await waitForRetryAfter(collected.headers, downstreamAbort.signal, walkDeadline, clock);
              if (verbose) {
                console.log(`[modelselect] stateless ${virtualId}: ${providerID}/${model} failed (${collected.status}); trying next chain candidate (targetProtocol=${targetProtocol}, endpoint=${stampedEndpoint || stampedEndpointPath})`);
              }
              continue;
            }
            try {
              const translated = await translateBufferedResponse(collected, targetProtocol, responseConverter, hostProtocol);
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
              collected = await collectUpstream(upstreamRes, maxUpstreamBodyBytes);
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
            const verdict = classifyStatelessFailure(collected.status, collected.text, opencodeVersion);
            logCandidate(stampedVirtual || virtualId || '-', providerID, model, collected.status, collected.text, verdict);
            if (isRosettaRequest && verdict.retry) {
              // The shared table names the cause; latch only when it says the
              // model is dead (quota, auth). A transient 5xx/404 stays
              // excluded by the session's tried list for this episode, not
              // for hours. No 'error' fallback: an unclassified failure is
              // not a quota signal.
              if (verdict.latch && onStatelessFailure) {
                try {
                  await onStatelessFailure({
                    virtualId: stampedVirtual,
                    providerID,
                    model,
                    status: collected.status,
                    bodyText: collected.text,
                    kind: verdict.kind,
                    ttlMs: verdict.ttlMs,
                    perModel: verdict.perModel,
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
              // Stamp the verdict onto the synthetic envelope: the real
              // body is hidden from the host, so without this the session
              // hooks can only re-classify our own "upstream error"
              // wording — a generic 403 became a 12h paid-limit latch and
              // a refusal became quota. The stamped kind is authoritative
              // downstream (see syntheticProxyInfo in v2.js).
              const upstreamCode = upstreamErrorCode(collected.text);
              sendJson(res, 503, {
                error: {
                  message: quota
                    ? `modelselect proxy: upstream usage limit on ${providerID}/${model}; failing over inside proxy (not forwarding 429)`
                    : `modelselect proxy: upstream error ${collected.status} on ${providerID}/${model}; failing over inside proxy (not forwarding provider error)`,
                  type: quota ? 'modelselect_upstream_quota' : 'modelselect_upstream_retry',
                  code: quota ? 'modelselect_upstream_quota' : 'modelselect_upstream_retry',
                  modelselect_kind: verdict.kind ?? 'unknown',
                  modelselect_ttl_ms: verdict.latch ? (verdict.ttlMs ?? null) : null,
                  modelselect_per_model: verdict.latch ? (verdict.perModel ?? null) : null,
                  // Preserve the real upstream status and a safe machine code
                  // so the exclusion log can say "upstream HTTP 403" instead
                  // of hiding it behind this synthetic 503. No bodies/prose.
                  modelselect_upstream_status: collected.status,
                  ...(upstreamCode ? { modelselect_upstream_code: upstreamCode } : {}),
                  ...(verdict.refusalSource ? { modelselect_refusal_source: verdict.refusalSource } : {}),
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
              await relayTranslatedStreaming(res, upstreamRes, targetProtocol, responseConverter, attemptSignal, hostProtocol);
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
            collected = await collectUpstream(upstreamRes, maxUpstreamBodyBytes);
          } catch (err) {
            sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
            return;
          }
          try {
            const translated = await translateBufferedResponse(collected, targetProtocol, responseConverter, hostProtocol);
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
            collected = await collectUpstream(upstreamRes, maxUpstreamBodyBytes);
          } catch (err) {
            if (attemptSignal.aborted && !downstreamAbort.signal.aborted) {
              const ref = `${providerID}/${model}`;
              noteSlowRef(virtualId, ref, clock());
              timedOutThisRequest.add(ref);
            }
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
          const verdict = classifyStatelessFailure(collected.status, collected.text, opencodeVersion);
          lastFailure = verdict.kind === 'invalid-output' ? nonRelayableFailure() : collected;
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
                  ttlMs: verdict.ttlMs,
                  perModel: verdict.perModel,
                });
                reconsultLatch = verdict.perModel === false;
              } catch {
                // A latch is an optimization; never break the request on it.
              }
            }
            await waitForRetryAfter(collected.headers, downstreamAbort.signal, walkDeadline, clock);
            if (verbose) {
              console.log(
                `[modelselect] stateless ${virtualId}: ${providerID}/${model} failed (${collected.status}); trying next chain candidate (targetProtocol=${targetProtocol}, endpoint=${stampedEndpoint || stampedEndpointPath})`,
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
        const chatPath = /\/(chat\/completions|responses|messages)\/?$/.test(inUrl.pathname);
        await relayStreaming(res, upstreamRes, wireProtocolFromPath(inUrl.pathname), chatPath && !passthrough);
        return;
      }
      if (await extendStatelessRateLimitRetry()) continue;
      break;
      }
      if (stateless && verbose) {
        console.log(`[modelselect] stateless ${virtualId}: no candidate left (tried ${tried.length})`);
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
      // A client that disconnected cannot receive an error response.
      if (downstreamAbort.signal.aborted || res.destroyed) {
        try {
          res.end();
        } catch {
          // already gone
        }
        return;
      }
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
  HEADER_PROTOCOL,
  HEADER_VIRTUAL,
  upstreamPath,
  upstreamErrorCode,
  verdictFromDecision,
  safeEndpointBasePath,
};
