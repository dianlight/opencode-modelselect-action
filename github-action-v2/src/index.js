'use strict';

/**
 * OpenCode + modelselect v2 action.
 *
 * The union of `dianlight/opencode-modelselect-action` (preselect + routing
 * rules) and `anomalyco/opencode/github` (run the agent in CI). Instead of
 * pinning one model for the whole job, it installs OpenCode, writes a global
 * opencode.json that loads the bundled modelselect plugin configured from
 * this action's inputs, and runs `opencode run`. The plugin resolves the model
 * per turn and fails over at runtime when a model is disabled, unavailable,
 * exhausted or errors for any other reason.
 *
 * Inputs are read from INPUT_* env vars (GitHub Actions convention). The
 * OpenCode token is never written to the plugin config: it is taken from
 * `opencode-token` or inherited from OPENCODE_API_KEY in the environment.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const { once } = require('node:events');

function getInput(name, { fallback = '' } = {}) {
  const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  return String(process.env[key] ?? fallback).trim();
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function warn(message) {
  console.log(`::warning::${message}`);
}

function notice(message) {
  console.log(`::notice::${message}`);
}

// Bounded timeouts (ms) for every child process and download we issue.
// Fail-closed: a timeout is reported via fail() and stops the step.
const TIMEOUTS = Object.freeze({
  preselect: 60 * 1000,
  versionCheck: 10 * 1000,
  install: 10 * 60 * 1000,
  sumsDownload: 30 * 1000,
  archiveDownload: 10 * 60 * 1000,
  extract: 5 * 60 * 1000,
  run: 30 * 60 * 1000,
  probe: 8 * 1000,
  probeDeadline: 30 * 1000,
});

// Bounded concurrency for preselection access probes: candidates are probed
// in chain order with at most PROBE_CONCURRENCY requests in flight.
const PROBE_CONCURRENCY = 3;

// Pinned upstream GitHub release for the hash-verified OpenCode 2 CLI.
// Upstream publishes unsigned SHA256SUMS (no cosign/signatures), so this pin
// is TOFU at pin-refresh time; refresh it deliberately via a PR.
const DEFAULT_OPENCODE_VERSION = 'v2.6.7';
const DEFAULT_RELEASE_BASE = 'https://github.com/anomalyco/opencode/releases/download';
const MAX_SUMS_BYTES = 1024 * 1024;
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;

function isExecTimeout(err, timeoutMs) {
  if (!err) return false;
  if (err.code === 'ETIMEDOUT') return true;
  // Node's child_process.execFileSync on timeout kills the child and throws
  // an error with killed:true (signal SIGTERM/SIGKILL) instead of a code.
  if (err.killed === true) return true;
  if (err.signal === 'SIGTERM' || err.signal === 'SIGKILL') return true;
  const msg = String(err.message || '');
  return /timed out/i.test(msg) || /ETIMEDOUT/.test(msg);
}

function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([k, v]) => {
    const value = v ?? '';
    // A CR/LF would break the `name=value` line format and could inject
    // extra outputs from a corrupt value — reject it instead.
    if (/[\r\n]/.test(String(k)) || /[\r\n]/.test(String(value))) {
      fail(`Output '${k}' must not contain a newline.`);
    }
    return `${k}=${value}`;
  });
  const target = process.env.GITHUB_OUTPUT;
  if (!target) {
    for (const line of lines) console.log(line);
    return;
  }
  fs.appendFileSync(target, `${lines.join('\n')}\n`, 'utf8');
}

/** Only include inputs the caller actually set, so plugin defaults still apply. */
function setIf(value, target, key) {
  if (value !== '' && value !== undefined && value !== null) target[key] = value;
}

function boolInput(name, fallback = false) {
  const raw = getInput(name);
  if (raw === '') return fallback;
  return raw.toLowerCase() === 'true' || raw === '1' || raw === 'yes';
}

function numberInput(name, fallback) {
  const raw = getInput(name);
  if (raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) fail(`Input '${name}' must be a number, got '${raw}'.`);
  return n;
}

/**
 * Optional OpenCode 2 permission rules, supplied as the JSON array the V2
 * config expects. `opencode run` is non-interactive: any rule that
 * resolves to `ask` blocks until the step timeout instead of showing a prompt.
 */
function permissionRules() {
  const raw = getInput('permissions');
  if (!raw) return [];
  let rules;
  try {
    rules = JSON.parse(raw);
  } catch (err) {
    fail(`Input 'permissions' is not valid JSON: ${err.message}`);
  }
  if (!Array.isArray(rules) || rules.some((r) => !r || typeof r !== 'object'
    || typeof r.action !== 'string' || typeof r.resource !== 'string'
    || !['allow', 'deny', 'ask'].includes(r.effect))) {
    fail("Input 'permissions' must be an array of { action, resource, effect } rules.");
  }
  return rules;
}

/** Plugin option object from this action's modelselect/plugin inputs. */
function pluginOptions() {
  const options = {};
  setIf(getInput('task-type'), options, 'taskType');
  setIf(getInput('default-task-type'), options, 'defaultTaskType');
  setIf(getInput('tier'), options, 'tier');
  setIf(getInput('auto-preference'), options, 'autoPreference');
  setIf(getInput('fallback-model'), options, 'fallbackModel');
  if (getInput('max-cost') !== '') options.maxCost = numberInput('max-cost', 0);
  setIf(getInput('available-providers'), options, 'availableProviders');
  setIf(getInput('config-url'), options, 'configUrl');
  setIf(getInput('config-v2-url'), options, 'configV2Url');
  setIf(getInput('registry-url'), options, 'registryUrl');
  setIf(getInput('catalog-url'), options, 'catalogUrl');
  setIf(getInput('task-types-url'), options, 'taskTypesUrl');
  setIf(getInput('usage-url'), options, 'usageUrl');
  setIf(getInput('announce'), options, 'announce');
  setIf(getInput('decision-model'), options, 'decisionModel');
  setIf(getInput('decision-endpoint'), options, 'decisionEndpoint');
  setIf(getInput('decision-refine'), options, 'decisionRefine');
  setIf(getInput('openchamber'), options, 'openchamber');
  setIf(getInput('small-model-task'), options, 'smallModelTask');
  if (getInput('history-chars') !== '') options.historyChars = numberInput('history-chars', 2000);

  const refresh = getInput('config-refresh-minutes');
  if (refresh !== '') options.configRefreshMinutes = numberInput('config-refresh-minutes', 1440);
  const threshold = getInput('decision-threshold');
  if (threshold !== '') options.decisionThreshold = numberInput('decision-threshold', 0.6);
  const timeout = getInput('decision-timeout-ms');
  if (timeout !== '') options.decisionTimeoutMs = numberInput('decision-timeout-ms', 10000);

  const mapRaw = getInput('agent-task-map');
  if (mapRaw) {
    try {
      options.agentTaskMap = JSON.parse(mapRaw);
    } catch (err) {
      fail(`Input 'agent-task-map' is not valid JSON: ${err.message}`);
    }
  }

  if (boolInput('verbose')) options.verbose = true;
  if (boolInput('suggest-only')) options.suggestOnly = true;
  if (boolInput('auto-small-model')) options.autoSmallModel = true;
  if (getInput('continuation') !== '' && !boolInput('continuation', true)) options.continuation = false;

  // Tokens are passed through the environment, never persisted to config.
  return options;
}

/**
 * `opencode run` validates --model before plugins register their virtual
 * provider, so the virtual anchor cannot be passed as MODEL in CI. When the
 * caller leaves `model` empty, run the v1 select-model action with the same
 * inputs and use its resolved model as the explicit MODEL. The plugin still
 * receives every routing option and owns runtime failover. A caller may pass
 * a `modelselect/auto-*` anchor explicitly on hosts where it is resolvable.
 */
function preselectModel() {
  const selector = path.resolve(__dirname, '..', '..', 'github-action', 'src', 'index.js');
  if (!fs.existsSync(selector)) fail(`select-model action not found at ${selector}.`);

  const outPath = path.join(os.tmpdir(), `modelselect-v2-${process.pid}-${Date.now()}.out`);
  const env = { ...process.env, GITHUB_OUTPUT: outPath };
  const forwarded = {
    'task-type': 'TASK-TYPE',
    tier: 'TIER',
    'auto-preference': 'AUTO-PREFERENCE',
    'fallback-model': 'FALLBACK-MODEL',
    'max-cost': 'MAX-COST',
    'available-providers': 'AVAILABLE-PROVIDERS',
    'config-url': 'CONFIG-URL',
    'config-v2-url': 'CONFIG-V2-URL',
    'registry-url': 'REGISTRY-URL',
    'catalog-url': 'CATALOG-URL',
    'usage-url': 'USAGE-URL',
    'opencode-token': 'OPENCODE-TOKEN',
  };
  env['INPUT_TASK-TYPE'] = getInput('task-type') || 'auto';
  // Empty tier keeps the v1 default: probe live quota when a token is
  // available, else free. Forcing 'auto' here hard-failed every no-token
  // CI run at the selector's token gate.
  const token = (getInput('opencode-token') || process.env.OPENCODE_API_KEY || '').trim();
  env['INPUT_TIER'] = getInput('tier') || (token ? 'auto' : 'free');
  for (const [input, key] of Object.entries(forwarded)) {
    const value = getInput(input);
    if (value) env[`INPUT_${key}`] = value;
  }
  let execError = null;
  const outputs = {};
  try {
    try {
      childProcess.execFileSync(process.execPath, [selector], {
        env,
        stdio: 'inherit',
        timeout: TIMEOUTS.preselect,
      });
    } catch (err) {
      execError = err;
    }
    if (!execError && fs.existsSync(outPath)) {
      for (const line of fs.readFileSync(outPath, 'utf8').split('\n')) {
        const at = line.indexOf('=');
        if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
      }
    }
  } finally {
    try {
      fs.unlinkSync(outPath);
    } catch {
      // ignore missing/unlinkable temp file
    }
  }
  if (execError) {
    if (isExecTimeout(execError, TIMEOUTS.preselect)) {
      fail(`select-model preselection timed out after ${TIMEOUTS.preselect}ms.`);
    }
    fail(`select-model preselection failed: ${execError?.message ?? execError}`);
  }
  if (!outputs.model) fail('select-model preselection returned no model.');
  let chain = [];
  try {
    chain = JSON.parse(outputs['model-chain'] || '[]');
  } catch {
    chain = [];
  }
  if (!Array.isArray(chain) || chain.length === 0) chain = [outputs.model];
  if (!chain.includes(outputs.model)) chain.unshift(outputs.model);
  return { model: outputs.model, chain };
}

/**
 * Cheap access check against Zen; keep the exact HTTP gate for the warning.
 * `signal` cancels this probe when a winner is found or the global deadline
 * expires. A per-probe timeout fails over to the next candidate; a genuine
 * network error fails open; external cancellation is reported to the caller
 * so it can stop (fail-closed on global deadline).
 */
async function probeModelAccess(model, token, { signal, timeoutMs = TIMEOUTS.probe, fetchImpl = fetch } = {}) {
  if (!token) return { ok: true };
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(signal?.reason ?? 'cancelled');
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort('probe-timeout');
  }, timeoutMs);
  try {
    const res = await fetchImpl('https://opencode.ai/zen/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: String(model).split('/').pop(),
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      }),
    });
    if (res.ok) return { ok: true };
    if (res.status === 400) return { ok: true }; // session-gated free routes still dispatch from OpenCode
    if ([401, 402, 403, 404, 429].includes(res.status)) return { ok: false, status: res.status };
    return { ok: true }; // unknown status: fail open, the plugin still gets a chance at failover
  } catch {
    if (signal?.aborted) return { cancelled: true, reason: signal.reason };
    if (timedOut) return { ok: false, status: 'timeout' };
    return { ok: true }; // unreachable probe is not evidence of a disabled model
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function probeRejection(result) {
  if (result?.status === 'timeout') return 'probe timed out';
  const labels = {
    401: 'unauthorized',
    402: 'payment required',
    403: 'model access disabled',
    404: 'model not found',
    429: 'rate-limited',
  };
  const label = labels[result?.status] || 'probe rejected';
  return `${label} (HTTP ${result?.status ?? '?'})`;
}

/**
 * Probe chain candidates in order with a rolling window of at most
 * `concurrency` in-flight probes. The earliest accessible candidate wins even
 * if a later one answers faster; on a winner the remaining in-flight probes
 * are aborted and drained. A global deadline fails closed (`timedOut: true`),
 * while genuine probe network errors fail open as before.
 */
async function resolveModelAccess(chain, token, {
  concurrency = PROBE_CONCURRENCY,
  probeTimeoutMs = TIMEOUTS.probe,
  globalTimeoutMs = TIMEOUTS.probeDeadline,
  probe = probeModelAccess,
  warn: report = warn,
} = {}) {
  const candidates = Array.from(chain || []);
  const checked = [];
  if (candidates.length === 0) return { model: null, checked, timedOut: false };
  const limit = Math.max(1, Math.floor(concurrency));
  const cancel = new AbortController();
  const deadline = setTimeout(() => cancel.abort('deadline'), globalTimeoutMs);
  const inFlight = new Map();
  const results = new Map();
  const waiters = [];
  const wake = () => {
    for (const resolve of waiters.splice(0)) resolve();
  };
  let launched = 0;
  let front = 0;
  let winner = null;

  const runProbe = async (candidate) => {
    try {
      return await probe(candidate, token, { signal: cancel.signal, timeoutMs: probeTimeoutMs });
    } catch (err) {
      if (cancel.signal.aborted) return { cancelled: true, reason: cancel.signal.reason };
      return { ok: true }; // unreachable probe is not evidence of a disabled model
    }
  };
  const launch = (idx) => {
    const entry = runProbe(candidates[idx]).then((result) => {
      inFlight.delete(idx);
      results.set(idx, result);
      wake();
    });
    inFlight.set(idx, entry);
    launched += 1;
  };
  const fill = () => {
    while (launched < candidates.length && inFlight.size < limit) launch(launched);
  };

  try {
    fill();
    while (winner === null && front < candidates.length) {
      // Consume settled results in strict chain order: a later candidate
      // cannot win while an earlier one is still unresolved.
      while (results.has(front)) {
        const result = results.get(front);
        results.delete(front);
        if (result?.cancelled) break; // global deadline or winner aborted the probes
        if (cancel.signal.reason === 'deadline') break;
        if (result?.ok) {
          winner = candidates[front];
          break;
        }
        const reason = probeRejection(result);
        report(`Model '${candidates[front]}' was rejected by the access probe (${reason}); trying the next chain candidate.`);
        checked.push({ ref: candidates[front], reason });
        front += 1;
      }
      if (winner !== null || cancel.signal.reason === 'deadline') break;
      fill();
      if (front < candidates.length && !results.has(front) && inFlight.size > 0) {
        await new Promise((resolve) => waiters.push(resolve));
      } else if (!results.has(front) && inFlight.size === 0) {
        break;
      }
    }
  } finally {
    if (winner !== null) cancel.abort('winner');
    else if (!cancel.signal.aborted) cancel.abort('done');
    clearTimeout(deadline);
    // Drain every launched probe before returning so no handles dangle.
    await Promise.allSettled([...inFlight.values()]);
  }
  return {
    model: winner,
    checked,
    timedOut: winner === null && cancel.signal.reason === 'deadline',
  };
}

async function resolvedModel(options = {}) {
  const explicit = getInput('model');
  if (explicit) return explicit;
  const { preselect = preselectModel, ...probeOptions } = options;
  const picked = preselect();
  if (!boolInput('probe-model-access')) return picked.model;
  const token = getInput('opencode-token') || process.env.OPENCODE_API_KEY || '';
  const resolution = await resolveModelAccess(picked.chain, token, probeOptions);
  if (resolution.timedOut) {
    fail(`Model access probe timed out after ${probeOptions.globalTimeoutMs ?? TIMEOUTS.probeDeadline}ms; no model resolved.`);
  }
  if (resolution.checked.length > 0) {
    warn(
      `No accessible chain candidate — checked ${resolution.checked.length}: ` +
        `${resolution.checked.map((c) => `${c.ref} (${c.reason})`).join(', ')}; ` +
        `keeping '${picked.model}'.`,
    );
  }
  return resolution.model ?? picked.model; // no reachable candidate: keep the original so the error surfaces
}

/**
 * Resolve OS-provided symlink aliases in a trusted base directory (such as
 * macOS /var -> /private/var) before joining fixed relative subpaths. Only the
 * base is canonicalized: symlinks in the subpath below it are still refused.
 */
function canonical(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

/**
 * Refuse any symlink among the existing components of `filePath`, from the
 * filesystem root downwards. O_NOFOLLOW only covers the final component, so
 * parent and intermediate components need explicit lstat checks. ENOENT (or
 * ENOTDIR) ends the walk: nothing below a missing/non-directory component can
 * exist yet.
 */
function assertNoSymlinkComponents(filePath) {
  const resolved = path.resolve(filePath);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return;
      throw err;
    }
    if (stat.isSymbolicLink()) {
      const err = new Error(`Refusing symlink component in config path: ${current}`);
      err.code = 'ELOOP';
      throw err;
    }
  }
}

/**
 * Read a plain-JSON config without following symlinks. Returns `{}` when the
 * file does not exist, and `null` (after warning) when the path is unsafe, is
 * not a regular file, or is not valid JSON — the caller then leaves it alone.
 */
function readJsonConfig(file) {
  let fd;
  try {
    assertNoSymlinkComponents(file);
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    if (!fs.fstatSync(fd).isFile()) {
      warn(`Existing config ${file} is not a regular file — leaving it untouched.`);
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
      return parsed === null ? {} : parsed;
    } catch {
      warn(`Existing config ${file} is not plain JSON — leaving it untouched.`);
      return null;
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return {};
    warn(`Refusing to read config ${file}: ${err?.message ?? err}`);
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Write a config atomically via a 0600 temp file in the same directory plus
 * rename. Re-verifies that no path component is a symlink after mkdirSync
 * (which follows symlinked parents), and removes the temp file on any failure.
 */
function writeJsonConfigAtomically(file, data) {
  const dir = path.dirname(path.resolve(file));
  const buf = Buffer.from(data, 'utf8');
  let temp;
  let fd;
  try {
    assertNoSymlinkComponents(file);
    fs.mkdirSync(dir, { recursive: true });
    assertNoSymlinkComponents(file);
    temp = path.join(
      dir,
      `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`,
    );
    assertNoSymlinkComponents(temp);
    fd = fs.openSync(
      temp,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
      0o600,
    );
    let offset = 0;
    while (offset < buf.length) {
      offset += fs.writeSync(fd, buf, offset, buf.length - offset);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    assertNoSymlinkComponents(file);
    fs.renameSync(temp, file);
    temp = undefined;
    return true;
  } catch (err) {
    warn(`Refusing to write config ${file}: ${err?.message ?? err}`);
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
    if (temp) {
      try {
        fs.unlinkSync(temp);
      } catch {
        // ignore missing/unlinkable temp file
      }
    }
  }
}

/**
 * Merge our plugin entry into an opencode.json without dropping the user's
 * other settings. Existing plugin entries for the same package are replaced.
 * A symlinked path, or a file that is not valid JSON (e.g. JSONC with
 * comments), is left untouched.
 */
function mergeConfig(file, pluginSource, options, permissions, websearch) {
  const existing = readJsonConfig(file);
  if (existing === null) return false;
  let config = existing;
  if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
  const plugins = Array.isArray(config.plugins) ? config.plugins.slice() : [];
  const kept = plugins.filter(
    (p) => !(p && typeof p === 'object' && String(p.package ?? '') === pluginSource),
  );
  kept.push({ package: pluginSource, options });
  config.plugins = kept;
  // V2 uses the last matching rule, so caller rules are appended after
  // existing ones: a narrow allow overrides a pre-existing broad "ask".
  if (permissions.length) {
    config.permissions = [...(Array.isArray(config.permissions) ? config.permissions : []), ...permissions];
  }
  // V2 removes the web search tool when `websearch` is false. Unattended runs
  // cannot answer its provider-selection question, so callers that do not wire
  // a search provider should disable it explicitly.
  if (websearch !== undefined) config.websearch = websearch;
  return writeJsonConfigAtomically(file, `${JSON.stringify(config, null, 2)}\n`);
}

function opencodeMajorVersion(bin) {
  let raw = '';
  try {
    raw = childProcess.execFileSync(bin, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUTS.versionCheck });
  } catch (err) {
    raw = `${err?.stdout ?? ''}${err?.stderr ?? ''}`;
  }
  const match = String(raw).match(/\bv?(\d+)\./);
  return match ? Number(match[1]) : null;
}

function releaseAssetName(platform = os.platform(), arch = os.arch()) {
  if (platform !== 'darwin' && platform !== 'linux') {
    fail(`Unsupported OpenCode 2 release platform: ${platform} (expected darwin or linux).`);
  }
  if (arch !== 'x64' && arch !== 'arm64') {
    fail(`Unsupported OpenCode 2 release architecture: ${arch} (expected x64 or arm64).`);
  }
  return `opencode-${platform}-${arch}.${platform === 'darwin' ? 'zip' : 'tar.gz'}`;
}

function installSources({ platform, arch } = {}) {
  const version = getInput('opencode-version') || DEFAULT_OPENCODE_VERSION;
  if (!/^v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9._-]+)?$/.test(version)) {
    fail(`Input 'opencode-version' must be a v2 release tag (e.g. '${DEFAULT_OPENCODE_VERSION}'), got '${version}'.`);
  }
  const base = (getInput('opencode-release-base-url') || `${DEFAULT_RELEASE_BASE}/${version}`).replace(/\/+$/, '');
  const sumsUrl = getInput('opencode-sums-url') || `${base}/SHA256SUMS`;
  for (const [name, url] of [['opencode-release-base-url', base], ['opencode-sums-url', sumsUrl]]) {
    let parsed;
    try { parsed = new URL(url); } catch { fail(`Input '${name}' is not a valid URL: ${url}`); }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      fail(`Input '${name}' must be an http(s) URL: ${url}`);
    }
  }
  const asset = releaseAssetName(platform, arch);
  return { version, base, sumsUrl, asset, archiveUrl: `${base}/${asset}` };
}

/** Strict `sha256sum` format; returns null on malformed manifest or missing asset. */
function parseSha256Sums(text, asset) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let expected = null;
  let entries = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line === '') continue;
    const match = line.match(/^([0-9a-fA-F]{64})[ \t]+\*?([^\s]+)\s*$/);
    if (!match) return null;
    entries += 1;
    if (match[2] === asset) {
      if (expected !== null) return null;
      expected = match[1].toLowerCase();
    }
  }
  return entries > 0 ? expected : null;
}

function isFetchTimeout(err) {
  const name = String(err?.name || err?.cause?.name || '');
  return name === 'TimeoutError' || name === 'AbortError' || isExecTimeout(err, 1);
}

async function fetchStream(url, timeoutMs) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (isFetchTimeout(err)) {
      throw Object.assign(new Error(`Request timed out after ${timeoutMs}ms: ${url}`), { timeout: true });
    }
    throw new Error(`Request failed for ${url}: ${err?.message ?? err}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  if (!res.body) throw new Error(`Empty response body fetching ${url}`);
  return res.body;
}

async function downloadText(url, { timeoutMs, maxBytes }) {
  const body = await fetchStream(url, timeoutMs);
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes: ${url}`);
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function downloadFile(url, dest, { timeoutMs, maxBytes }) {
  const body = await fetchStream(url, timeoutMs);
  const hash = crypto.createHash('sha256');
  let size = 0;
  const out = fs.createWriteStream(dest, { mode: 0o600 });
  // once(out, 'open' | 'drain') and out.end(cb) surface stream errors; this
  // guard prevents a late unhandled 'error' event after destroy().
  out.on('error', () => {});
  try {
    await once(out, 'open');
    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes: ${url}`);
      hash.update(buf);
      if (!out.write(buf)) await once(out, 'drain');
    }
    await new Promise((resolve, reject) => { out.end((err) => (err ? reject(err) : resolve())); });
  } catch (err) {
    out.destroy();
    try { fs.unlinkSync(dest); } catch { /* best effort */ }
    throw err;
  }
  return { sha256: hash.digest('hex'), size };
}

function extractArchive(archivePath, asset, extractDir) {
  let cmd;
  let args;
  if (asset.endsWith('.zip')) {
    cmd = 'unzip';
    args = ['-q', '-o', archivePath, 'opencode', '-d', extractDir];
  } else if (asset.endsWith('.tar.gz') || asset.endsWith('.tar')) {
    const head = Buffer.alloc(2);
    const fd = fs.openSync(archivePath, 'r');
    try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
    cmd = 'tar';
    args = [head[0] === 0x1f && head[1] === 0x8b ? '-xzf' : '-xf', archivePath, '-C', extractDir, 'opencode'];
  } else {
    fail(`Unsupported OpenCode 2 release asset: ${asset}`);
  }
  try {
    childProcess.execFileSync(cmd, args, { stdio: 'inherit', timeout: TIMEOUTS.extract });
  } catch (err) {
    if (isExecTimeout(err, TIMEOUTS.extract)) {
      throw Object.assign(new Error(`Extraction timed out after ${TIMEOUTS.extract}ms.`), { timeout: true });
    }
    throw new Error(`Could not extract ${asset}: ${err?.message ?? err}`);
  }
}

async function installOpenCode({ home, platform, arch } = {}) {
  const installHome = home || canonical(os.homedir());
  const bin = path.join(installHome, '.opencode', 'bin', 'opencode');
  const major = fs.existsSync(bin) ? opencodeMajorVersion(bin) : null;
  if (major === 2) {
    notice(`OpenCode 2 already installed at ${bin}`);
  } else {
    const sources = installSources({ platform, arch });
    notice(major
      ? `OpenCode ${major} found; installing OpenCode 2 ${sources.version} (${sources.asset}) at ${bin}`
      : `Installing OpenCode 2 ${sources.version} (${sources.asset})…`);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-v2-install-'));
    try {
      let sumsText;
      try {
        sumsText = await downloadText(sources.sumsUrl, {
          timeoutMs: TIMEOUTS.sumsDownload, maxBytes: MAX_SUMS_BYTES,
        });
      } catch (err) {
        if (err.timeout) fail(`OpenCode 2 SHA256SUMS download timed out after ${TIMEOUTS.sumsDownload}ms.`);
        fail(`Could not download OpenCode 2 SHA256SUMS: ${err?.message ?? err}`);
      }
      const expected = parseSha256Sums(sumsText, sources.asset);
      if (!expected) {
        fail(`Missing or malformed SHA256SUMS entry for '${sources.asset}' at ${sources.sumsUrl}.`);
      }
      const archivePath = path.join(tempDir, sources.asset);
      let actual;
      try {
        ({ sha256: actual } = await downloadFile(sources.archiveUrl, archivePath, {
          timeoutMs: TIMEOUTS.archiveDownload, maxBytes: MAX_ARCHIVE_BYTES,
        }));
      } catch (err) {
        if (err.timeout) fail(`OpenCode 2 archive download timed out after ${TIMEOUTS.archiveDownload}ms.`);
        fail(`Could not download OpenCode 2 archive ${sources.asset}: ${err?.message ?? err}`);
      }
      if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'))) {
        fail(`OpenCode 2 archive checksum mismatch for '${sources.asset}': expected ${expected}, got ${actual}.`);
      }
      const extractDir = path.join(tempDir, 'extract');
      fs.mkdirSync(extractDir);
      try {
        extractArchive(archivePath, sources.asset, extractDir);
      } catch (err) {
        if (err.timeout) fail(`OpenCode 2 installer timed out after ${TIMEOUTS.extract}ms.`);
        fail(`Could not install OpenCode 2: ${err?.message ?? err}`);
      }
      const extractedBin = path.join(extractDir, 'opencode');
      const extractedStat = fs.lstatSync(extractedBin, { throwIfNoEntry: false });
       if (!extractedStat || extractedStat.isSymbolicLink() || !extractedStat.isFile()) {
        fail(`OpenCode 2 archive '${sources.asset}' did not contain an 'opencode' binary.`);
      }
      fs.mkdirSync(path.dirname(bin), { recursive: true });
      const stagedBin = path.join(path.dirname(bin), `.opencode-install-${process.pid}-${Date.now()}`);
      try {
        fs.copyFileSync(extractedBin, stagedBin);
        fs.chmodSync(stagedBin, 0o755);
        fs.renameSync(stagedBin, bin);
      } catch (err) {
        try { fs.unlinkSync(stagedBin); } catch { /* best effort */ }
        fail(`Could not install OpenCode 2 binary at ${bin}: ${err?.message ?? err}`);
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    if (!fs.existsSync(bin) || opencodeMajorVersion(bin) !== 2) {
      fail('OpenCode 2 installer did not leave a v2 binary at ~/.opencode/bin/opencode.');
    }
  }
  const pathFile = process.env.GITHUB_PATH;
  if (pathFile) {
    fs.appendFileSync(pathFile, `${path.dirname(bin)}\n`, 'utf8');
  }
  return bin;
}

async function main() {
  const model = await resolvedModel();
  const options = pluginOptions();
  const permissions = permissionRules();
  const websearchRaw = getInput('websearch');
  let websearch;
  if (websearchRaw !== '') {
    try {
      websearch = JSON.parse(websearchRaw);
    } catch (err) {
      fail(`Input 'websearch' is not valid JSON: ${err.message}`);
    }
    if (websearch !== false && (websearch === null || typeof websearch !== 'object' || Array.isArray(websearch))) {
      fail("Input 'websearch' must be false or a JSON object (e.g. {\"provider\":\"exa\"}).");
    }
  }
  const pluginPackage = getInput('plugin-package');
  const bundled = path.resolve(__dirname, '..', '..', 'plugin');
  const pluginSource = pluginPackage || bundled;
  if (!pluginPackage && !fs.existsSync(path.join(bundled, 'index.js'))) {
    fail(`Bundled plugin not found at ${bundled}; pass 'plugin-package' explicitly.`);
  }

  const workspace = canonical(process.env.GITHUB_WORKSPACE || process.cwd());
  const globalConfig = path.join(canonical(os.homedir()), '.config', 'opencode', 'opencode.json');
  const projectConfig = path.join(workspace, '.opencode', 'opencode.json');
  const written = [
    mergeConfig(globalConfig, pluginSource, options, permissions, websearch),
    mergeConfig(projectConfig, pluginSource, options, permissions, websearch),
  ];
  if (!written.some(Boolean)) fail(`Could not write a plugin config (tried ${globalConfig} and ${projectConfig}).`);

  const bin = await installOpenCode();
  const childEnv = {
    ...process.env,
    MODEL: model,
    SHARE: getInput('share'),
    USE_GITHUB_TOKEN: getInput('use_github_token', { fallback: 'false' }),
    MENTIONS: getInput('mentions'),
    OIDC_BASE_URL: getInput('oidc_base_url'),
  };
  const token = getInput('opencode-token');
  if (token) childEnv.OPENCODE_API_KEY = token;

  // V2 dropped the `github` subcommand: the non-interactive entry point is
  // `opencode run`. Pass the preselected model, agent and variant as CLI flags
  // (run does not read MODEL/AGENT/VARIANT from the environment), and the
  // prompt as a positional message after `--` so it can never be parsed as a
  // flag. `--auto` keeps unattended runs from waiting on a permission ask;
  // explicit deny rules from the permissions input still win.
  const variant = getInput('variant');
  const runModel = variant && !model.includes('#') ? `${model}#${variant}` : model;
  const runArgs = ['run', '--model', runModel, '--auto'];
  const agent = getInput('agent');
  if (agent) runArgs.push('--agent', agent);
  const prompt = getInput('prompt');
  if (prompt) runArgs.push('--', prompt);

  notice(`Running opencode run with model '${runModel}' and modelselect plugin '${pluginSource}'.`);
  let exitCode = 0;
  try {
    childProcess.execFileSync(bin, runArgs, { env: childEnv, cwd: workspace, stdio: 'inherit', timeout: TIMEOUTS.run });
  } catch (err) {
    if (isExecTimeout(err, TIMEOUTS.run)) {
      fail(`opencode run timed out after ${TIMEOUTS.run}ms.`);
    }
    exitCode = Number.isInteger(err?.status) ? err.status : 1;
    console.error(`::error::opencode run failed (exit ${exitCode}).`);
  }

  writeOutputs({
    model,
    'plugin-config': written[0] ? globalConfig : projectConfig,
    'plugin-source': pluginSource,
  });
  process.exitCode = exitCode;
}

if (require.main === module) {
  main().catch((err) => fail(`Unexpected error: ${err?.message ?? err}`));
}

module.exports = {
  getInput,
  fail,
  warn,
  notice,
  writeOutputs,
  setIf,
  boolInput,
  numberInput,
  permissionRules,
  pluginOptions,
  preselectModel,
  probeModelAccess,
  probeRejection,
  resolveModelAccess,
  resolvedModel,
  PROBE_CONCURRENCY,
  canonical,
  assertNoSymlinkComponents,
  readJsonConfig,
  writeJsonConfigAtomically,
  mergeConfig,
  opencodeMajorVersion,
  installOpenCode,
  installSources,
  releaseAssetName,
  parseSha256Sums,
  fetchStream,
  downloadText,
  downloadFile,
  extractArchive,
  isFetchTimeout,
  main,
  TIMEOUTS,
  isExecTimeout,
  DEFAULT_OPENCODE_VERSION,
};
