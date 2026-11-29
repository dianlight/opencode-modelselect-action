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
const { classifyFreeFailure, isProtocolMismatch } = require('./shared/core/free-quota');

const HEADER_PROVIDER = 'x-modelselect-provider';
const HEADER_MODEL = 'x-modelselect-model';
const HEADER_ENDPOINT = 'x-modelselect-endpoint';
const HEADER_ENDPOINT_PATH = 'x-modelselect-endpoint-path';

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
]);

const SKIP_RESPONSE_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection', 'content-encoding']);

const MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_STATELESS_ATTEMPTS = 8;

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

// A model absent from the runtime's catalog can never answer this request.
// It is a routing miss, not an exhausted model: retry another candidate but
// do not latch this one for hours.
const MODEL_MISSING_RE =
  /modelnotfounderror|model\s+not\s+found|no\s+such\s+model|model\s+.*?does\s+not\s+exist/i;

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
  if (isProtocolMismatch(null, text) || MODEL_MISSING_RE.test(text)) {
    return { retry: true, latch: false };
  }
  if (s === 400 && !classified.exhausted) return { retry: false, latch: false };
  // Some providers answer HTTP 200 with an error envelope. Only treat it as
  // a model failure when it is clearly an error object, never a payload with
  // an innocuous `error: null` field.
  const embeddedError = s >= 200 && s < 300 && /"error"\s*:\s*\{/.test(text);
  if (
    classified.exhausted ||
    classified.rateLimited ||
    embeddedError ||
    s === 402 ||
    s === 429 ||
    (Number.isFinite(s) && s >= 500)
  ) {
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
  const server = http.createServer(async (req, res) => {
    try {
      const raw = await readBody(req);
      const inUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const stampedProvider = String(req.headers[HEADER_PROVIDER] ?? '').trim();
      const stampedModel = String(req.headers[HEADER_MODEL] ?? '').trim();
      const stampedEndpointPath = safeEndpointBasePath(req.headers[HEADER_ENDPOINT_PATH]);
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
      const attempts = stateless ? MAX_STATELESS_ATTEMPTS : 1;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        let providerID = stampedProvider;
        let model = stampedModel;
        let endpointBasePath = stampedEndpointPath;
        if (stateless) {
          let pick = null;
          try {
            pick = await resolveFallback({ virtualId, body: parsedBody, pathname: inUrl.pathname, tried });
          } catch (err) {
            sendJson(res, 502, { error: { message: `modelselect proxy: ${err?.message ?? err}` } });
            return;
          }
          if (!pick || !pick.providerID || !pick.id) break;
          providerID = String(pick.providerID);
          model = String(pick.id);
          endpointBasePath = safeEndpointBasePath(pick.endpointPath) || endpointBasePath;
          const fullRef = `${providerID}/${model}`;
          if (tried.includes(fullRef)) continue;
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
        let out = raw.length ? raw.toString('utf8') : '';
        if (out && parsedBody && typeof parsedBody === 'object' && parsedBody.model !== undefined) {
          parsedBody.model = model;
          out = JSON.stringify(parsedBody);
        }
        const upstreamBase = endpointBasePath
          ? `${new URL(up.baseURL).origin}${endpointBasePath}`
          : String(up.baseURL).replace(/\/+$/, '');
        const target = `${upstreamBase}${upstreamPath(inUrl.pathname)}${inUrl.search}`;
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
          relayBuffered(res, collected);
          return;
        }
        await relayStreaming(res, upstreamRes);
        return;
      }
      if (stateless && lastFailure) {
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
  upstreamPath,
  safeEndpointBasePath,
};
