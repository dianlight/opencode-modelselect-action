/* openchamber-modelselect — local service for the host-rendered Work Status
 * section (`contributes.statusSection.source`, OpenChamber >= 2.6.1) and for
 * the settings panel.
 *
 * SOURCE FILE — do not edit service/main.js by hand. Rebuild with:
 *   bun install && bunx openchamber-guest-bundle --node service/src/main.js service/main.js
 * and commit the bundle.
 *
 * The host spawns this process (the `contributes.service` grant, `keepRunning`)
 * and binds a loopback port. Roles:
 * - `GET /status?directory=&sessionId=` — the section's answer (`view.js`);
 *   POST is a control event (`session-enabled`, `tier`, `models-toggle`,
 *   `exhausted-toggle`, `wait-arm`, `status-refresh`).
 * - `GET/POST /config` — the settings panel's whole read/write surface, so the
 *   package needs no `files` capability and no `filesystem` paths.
 * - `GET /chain?task=` — the models preview, computed here (`chain.js`).
 * - `GET /pick?session=` — the one-line pick behind the session action.
 * - `POST /quota` — the usage provider (`provides: ["quota"]`).
 * - `POST /waits/start`, `POST /waits/check` — stateless wait answers: the host
 *   owns the wait state, this service only reads the latch/sync files.
 * - `POST /session-events` — turn lifecycle events, which the service records
 *   as per-session delivery state, plus the agent's permission requests and
 *   forms, which it answers on the user's behalf (`sessionControl.answers`)
 *   when the `sessionAnswers` switch is on; permission requests go through the
 *   deny-by-default allowlist in `permissions.js`. Off, only the asks are dropped.
 * - `GET /health` — the host's ready probe.
 * Every request carries `Authorization: Bearer $OPENCHAMBER_SERVICE_TOKEN`.
 *
 * The process keeps the plugin's caches fresh on a timer (routing sync + the
 * host-detection session map) instead of writing them from a GET, and reports
 * a missing plugin on the extension's card through `needsConfiguration`
 * (`createServiceHost`).
 *
 * Project cache (written by the plugin, see plugin/src/shared/):
 * - `status-<sessionID>.json`   newest pick per session
 * - `delivery-<sessionID>.json` last turn state from host session events (service-owned)
 * - `free-quota.json`           per-model free-tier latch
 * - `usage-limits.json`         Go quota snapshot
 * - `routing-sync.json`         {"sync":bool} — router-sync state
 * - `disabled-<sessionID>.json` per-session modelselect on/off (service-owned)
 * - `model-config-cache.json`   task types (feeding the routing sync)
 * - `openchamber-sessions.json` host-detection evidence (this service writes)
 */
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import routingShared from '../../../core/routing.js';
import freeQuotaShared from '../../../core/free-quota.js';
import {
  createServiceHost,
  readSessionEventRequest,
  readQuotaProviderRequest,
  SESSION_EVENTS_PATH,
  SERVICE_SCHEDULE_PATH,
  readServiceScheduleRequest,
  WAITS_START_PATH,
  WAITS_CHECK_PATH,
  WAIT_SUMMARY_MAX,
  readWaitStartRequest,
  readWaitCheckRequest,
} from '@openchamber/sdk';
import { buildView, pickSummary, TIER_OPTIONS } from './view.js';
import { computeModelsView, inventoryKeys } from './chain.js';
import { buildQuotaUsage, goMetersFromUsage } from './quota.js';
import { computeFormValues, formMessage, knownValues, PAGE_MESSAGE, PERMISSION_MESSAGE } from './answers.js';
import { createPermissionGate, PERMISSION_CONFIG_FILE } from './permissions.js';
import * as store from './store.js';

const { syncRouting } = routingShared;
const { latchEntries, freeQuotaFresh } = freeQuotaShared;
const {
  CACHE_REL,
  SESSION_MAP_FILE
} = store;

// Keep in sync with the plugin read window (plugin/src/shared/host.js).
const SESSION_MAP_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_MAP_TOUCH_MS = 60 * 1000;
// Session ids never reach the service (the source contract is
// project-scoped), so before the first routed turn the map carries this
// synthetic key: any fresh entry is what the plugin's setup probe reads.
const HOST_EVIDENCE_KEY = 'openchamber';

const ROUTING_SYNC_THROTTLE_MS = 30 * 1000;
// The two ids declared in the manifest's `contributes.service.schedule`.
const SCHEDULE_ROUTING_REFRESH = 'routing-refresh';
const SCHEDULE_QUOTA_PROBE = 'quota-probe';
const SCHEDULE_IDS = new Set([SCHEDULE_ROUTING_REFRESH, SCHEDULE_QUOTA_PROBE]);
const BODY_MAX = 16 * 1024;
// A session event carries the form the agent shows, so it needs more room
// than a control event.
const EVENT_BODY_MAX = 256 * 1024;
// Live Go refresh (the provider role hands over the real OpenCode key):
// same endpoint as the plugin's default, one attempt per minute at most.
const DEFAULT_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const LIVE_GO_TIMEOUT_MS = 8000;
const LIVE_GO_THROTTLE_MS = 60 * 1000;
let liveGoCache = { token: '', at: 0, tried: false, meters: null };
const TIER_VALUES = TIER_OPTIONS.map((o) => o.value);
// Guest SDK session events are turn/presence types only: there is no
// `delivery` or `activity` event. The turn events carry the state we can show,
// and an ask is the agent waiting on the user.
const TURN_EVENT_TYPES = new Set(['turn-started', 'turn-finished', 'turn-failed']);
const ASK_EVENT_TYPES = new Set(['permission-asked', 'question-asked']);
// A view row/toast never needs the full 64k reply the host may send.
const DELIVERY_PREVIEW_MAX = 160;

const TOKEN = String(process.env.OPENCHAMBER_SERVICE_TOKEN || '');
const rawPort = process.env.OPENCHAMBER_SERVICE_PORT;
const PORT = Number(rawPort);

function fail(message) {
  process.stderr.write('[modelselect] ' + message + '\n');
  process.exit(1);
}

if (!TOKEN) fail('OPENCHAMBER_SERVICE_TOKEN is missing');
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  fail('OPENCHAMBER_SERVICE_PORT is missing or invalid: ' + String(rawPort));
}

// --- extension card ---------------------------------------------------------

/** Service calls need the host's callback listener; tests run without it. */
let serviceHost = null;
try {
  if (process.env.OPENCHAMBER_HOST_CALLBACK_URL) {
    serviceHost = createServiceHost({ env: process.env });
  }
} catch (e) {
  process.stderr.write('[modelselect] could not create service host: ' + messageOf(e, 'unknown error') + '\n');
  serviceHost = null;
}

let lastCardState = null;

/**
 * Tell the extension's card why the section is empty, once per state change
 * (the host rate-limits these, and the card keeps the message until cleared).
 */
function reportCardState(state, message) {
  if (state === lastCardState) return;
  lastCardState = state;
  if (!serviceHost) return;
  void serviceHost.needsConfiguration(message || null).catch(() => {
    // Older hosts/tests: the card is a nicety, never a read dependency
    lastCardState = null;
  });
}

// --- side effects (best effort, never block the answer) -------------------

const syncAt = new Map();
const seenDirectories = new Set();

/** Per-turn routing refresh; throttled per project. */
async function maybeSyncRouting(directory, syncEnabled) {
  if (!syncEnabled) return;
  const last = syncAt.get(directory) || 0;
  if (Date.now() - last < ROUTING_SYNC_THROTTLE_MS) return;
  syncAt.set(directory, Date.now());
  await syncRouting({
    readJson: (logical) => store.readJsonAt(directory, logical),
    writeJson: (logical, value) => store.writeJsonAt(directory, logical, value)
  });
}

const mapAt = new Map();

/**
 * Keep `<cacheDir>/openchamber-sessions.json` fresh — the plugin reads it as
 * "this project is OpenChamber-hosted". One entry per routed session; when
 * no session has routed yet, the synthetic host key stands in so a fresh
 * project is detected before its first turn. Single writer, 30 d TTL.
 */
async function touchSessionMap(cacheDir, sessionIDs) {
  const last = mapAt.get(cacheDir) || 0;
  if (Date.now() - last < SESSION_MAP_TOUCH_MS) return;
  mapAt.set(cacheDir, Date.now());
  const file = path.join(cacheDir, SESSION_MAP_FILE);
  return store.withFileQueue(file, async () => {
    const stored = await store.readJsonFile(file);
    const sessions = stored && typeof stored.sessions === 'object' && stored.sessions ? stored.sessions : {};
    const now = Date.now();
    let changed = false;
    Object.keys(sessions).forEach((id) => {
      const seen = sessions[id];
      if (typeof seen !== 'number' || !Number.isFinite(seen) || now - seen > SESSION_MAP_TTL_MS) {
        delete sessions[id];
        changed = true;
      }
    });
    const keys = sessionIDs.length ? sessionIDs : [HOST_EVIDENCE_KEY];
    keys.forEach((id) => {
      if (sessions[id] === now) return;
      sessions[id] = now;
      changed = true;
    });
    if (!changed) return;
    await store.writeJsonAtomic(file, { version: 1, sessions: sessions });
  });
}

/** One maintenance pass over every project this process has been asked about. */
async function maintain() {
  for (const directory of Array.from(seenDirectories)) {
    try {
      const syncOn = await store.readRoutingSync(directory);
      await maybeSyncRouting(directory, syncOn);
      const cacheDir = store.cacheDirOf(directory);
      // Prune first so this pass's status scan and session-map stamp never
      // resurrect a file the prune just dropped.
      await store.pruneStaleSessionFiles(cacheDir);
      const statuses = await store.listStatuses(cacheDir);
      await touchSessionMap(cacheDir, statuses.map((s) => s.sessionID));
    } catch (e) {
      process.stderr.write('[modelselect] maintenance pass failed: ' + messageOf(e, 'unknown error') + '\n');
    }
  }
}

// --- views ----------------------------------------------------------------

/** The stored plugin `tier` option, from an already-read global config. */
function tierOf(current) {
  if (!current || !current.parseOk || current.entry.form === 'missing') return null;
  const tier = typeof current.entry.options.tier === 'string' ? current.entry.options.tier : 'auto';
  return TIER_VALUES.includes(tier) ? tier : 'auto';
}

/**
 * Per-request caps and Go dollar allowance of the model in the newest pick.
 * Read from the v1 config cache (the section already reads it for task types)
 * so the host-rendered status needs no extra file or network call.
 */
function pickedCaps(config, model, registry) {
  if (!model) return null;
  const types = (config && (config['task-types'] || config.taskTypes)) || {};
  const bare = String(model).split('/').pop();
  for (const entry of Object.values(types)) {
    if (!entry || typeof entry !== 'object') continue;
    for (const key of ['go_ranked', 'free_ranked']) {
      const rows = Array.isArray(entry[key]) ? entry[key] : [];
      const row = rows.find((r) => r && typeof r.model === 'string' &&
        (r.model === model || r.model === bare));
      if (!row) continue;
      const caps = {
        output: typeof row.output === 'number' && row.output > 0 ? row.output : null,
        monthlyUsage: row.monthly_usage && typeof row.monthly_usage === 'object'
          ? row.monthly_usage : null,
      };
      if (caps.output || caps.monthlyUsage) return caps;
      // Slim rows carry no caps: fall through to the registry lookup.
      break;
    }
  }
  const models = registry && typeof registry === 'object' && !Array.isArray(registry.models)
    ? registry.models : {};
  const parts = String(model).split('/');
  const provider = parts.length > 1 ? parts[0].toLowerCase() : '';
  for (const entry of Object.values(models)) {
    const variants = entry && Array.isArray(entry.variants) ? entry.variants : [];
    const variant = variants.find((v) => v && typeof v === 'object' &&
      (provider ? String(v.provider || '').toLowerCase() === provider && v.model === bare
        : v.model === bare));
    if (!variant) continue;
    const caps = {
      output: typeof variant.output === 'number' && variant.output > 0 ? variant.output : null,
      monthlyUsage: variant.monthly_usage && typeof variant.monthly_usage === 'object'
        ? variant.monthly_usage : null,
    };
    return caps.output || caps.monthlyUsage ? caps : null;
  }
  return null;
}

// The chat anchors whose sessions the chain status explains. auto-small is
// deliberately out: it serves stateless utility calls, not the chat's chain.
const AUTO_ANCHOR_RE = /^modelselect\/auto-(free-first|go-first|rosetta)$/;

// The chain inputs change only when the plugin refreshes its caches, so a
// short cache keeps the 2 s status poll from re-reading the registry and the
// inventory on every tick. Countdowns are rendered with the request's `now`,
// never with the cache time.
const CHAIN_INPUTS_TTL_MS = 5000;
const chainInputs = new Map();
// Status-view toggles (model list, exhausted details), per project. The host
// polls the view, so the open/closed state has to live here between reads.
const statusUi = new Map();

function uiStateOf(directory) {
  if (!statusUi.has(directory)) {
    statusUi.set(directory, { modelsOpen: false, exhaustedOpen: false });
  }
  return statusUi.get(directory);
}

async function readChainInputs(directory, now) {
  const hit = chainInputs.get(directory);
  if (hit && now - hit.at < CHAIN_INPUTS_TTL_MS) return hit.value;
  const [configV2, registry, runtimeInventory] = await Promise.all([
    store.readConfigV2(directory),
    store.readRegistry(directory),
    store.readRuntimeInventory(directory)
  ]);
  const value = { configV2, registry, runtimeInventory };
  chainInputs.set(directory, { at: now, value });
  return value;
}

/**
 * The models-chain preview for an auto-* session, or null.
 *
 * The status file carries the anchor the plugin routed through; the preview
 * itself is the same `computeModelsView` the panel's Models tab uses, with the
 * anchor pinning the preference. Read only here: no network, no writes.
 */
async function readChainFor(directory, status, catalog, latchData, usage, options, now) {
  const anchor = status && typeof status.anchor === 'string' ? status.anchor : '';
  if (!AUTO_ANCHOR_RE.test(anchor)) return null;
  try {
    const inputs = await readChainInputs(directory, now);
    const exclusionLog = await store.readExclusionLog(directory);
    return computeModelsView({
      taskType: status.taskType,
      catalogConfig: (catalog && catalog.config) || catalog || null,
      configV2: inputs.configV2,
      options,
      latchData,
      usage,
      registry: inputs.registry,
      runtimeInventory: inputs.runtimeInventory,
      exclusionLog,
      now,
      anchor
    });
  } catch (e) {
    return null;
  }
}

async function readView(directory, sessionID) {
  const now = Date.now();
  if (!directory) {
    reportCardState('no-project', null);
    return buildView({ now: now, directory: null });
  }
  seenDirectories.add(directory);

  const cacheDir = store.cacheDirOf(directory);
  // The host names the open session on newer hosts; show that session, not
  // whichever status file happens to be newest in the project. A session with
  // no status yet stays empty (the plugin routes on its first turn) instead of
  // borrowing another session's pick. Older hosts send no session id, so the
  // newest pick stays the fallback.
  let newest = null;
  const wanted = String(sessionID || '');
  if (wanted) {
    const data = await store.readSessionStatus(directory, wanted);
    if (data) newest = { sessionID: String(data.sessionID || wanted), data };
  } else {
    newest = store.newestStatus(await store.listStatuses(cacheDir));
  }
  const activeSession = newest ? newest.sessionID : wanted;

  const [syncOn, freeQuota, usage, config, pluginConfig, delivery, failedRefs, wait, sessionDisabled] = await Promise.all([
    store.readRoutingSync(directory),
    store.readLatch(directory),
    store.readUsage(directory),
    store.readJsonAt(directory, path.join(CACHE_REL, 'model-config-cache.json')),
    store.readPluginConfig(),
    store.readSessionDelivery(directory, activeSession),
    store.readFailedRefs(directory, activeSession, now),
    store.readWaitState(directory, activeSession),
    store.readSessionDisabled(directory, activeSession)
  ]);

  // The card carries the fix; the section only says it is empty.
  if (!pluginConfig.parseOk) {
    reportCardState('config-broken',
      'The global OpenCode config is not valid JSON, so the settings panel cannot save. Fix ' +
      pluginConfig.path + ' and reload OpenCode.');
  } else if (pluginConfig.entry.form === 'missing') {
    reportCardState('plugin-missing',
      'Add the modelselect plugin to ' + pluginConfig.path +
      ' — it is loaded by both OpenChamber and standalone OpenCode.');
  } else {
    reportCardState('ok', null);
  }

  const chainView = await readChainFor(
    directory,
    newest && newest.data,
    config,
    freeQuota,
    usage,
    pluginConfig.entry.options || {},
    now
  );

  const chainInputsForCaps = await readChainInputs(directory, now);

  return buildView({
    now: now,
    directory: directory,
    found: Boolean(newest),
    status: newest ? newest.data : null,
    sessionID: activeSession || '',
    knownTypes: store.knownTaskTypes(config),
    pickedCaps: pickedCaps(config, newest && newest.data && newest.data.model, chainInputsForCaps.registry),
    sync: syncOn,
    freeQuota: freeQuota,
    usage: usage,
    globalEntry: { checked: true, entry: pluginConfig.entry.form !== 'missing' },
    tierOption: tierOf(pluginConfig),
    delivery: delivery,
    wait: wait || null,
    chainView: chainView,
    failedRefs: failedRefs,
    ui: uiStateOf(directory),
    sessionDisabled: sessionDisabled === true
  });
}

/** The plugin options a frame may see: the write-only secrets never go out. */
function publicOptions(options) {
  const out = Object.assign({}, options || {});
  delete out.token;
  return out;
}

/** Everything the settings panel needs for its three tabs, in one read. */
async function readConfig(directory, sessionID) {
  const [pluginConfig, catalog, extConfig, sessionStatus] = await Promise.all([
    store.readPluginConfig(),
    store.readCatalog(directory),
    store.readExtensionConfig(),
    store.readSessionStatus(directory, sessionID)
  ]);
  return {
    pluginConfig: {
      parseOk: pluginConfig.parseOk,
      exists: pluginConfig.exists,
      parseError: pluginConfig.parseError || '',
      entry: {
        form: pluginConfig.entry.form,
        package: pluginConfig.entry.package,
        options: publicOptions(pluginConfig.entry.options)
      }
    },
    pluginConfigPath: pluginConfig.path,
    extensionPath: store.MODELSELECT_CONFIG_PATH,
    catalog: { types: catalog.types, bounds: catalog.bounds },
    extConfig: extConfig,
    sessionTask: sessionStatus && typeof sessionStatus.taskType === 'string'
      ? sessionStatus.taskType : ''
  };
}

async function readChain(directory, taskType) {
  const [catalog, configV2, registry, options, latch, usage, inventory, exclusionLog] = await Promise.all([
    store.readCatalog(directory),
    store.readConfigV2(directory),
    store.readRegistry(directory),
    store.storedPluginOptions(),
    store.readLatch(directory),
    store.readUsage(directory),
    store.readRuntimeInventory(directory),
    store.readExclusionLog(directory)
  ]);
  return computeModelsView({
    taskType: taskType,
    catalogConfig: catalog.config,
    configV2,
    options: options,
    latchData: latch,
    usage: usage,
    registry: registry,
    runtimeInventory: inventory,
    exclusionLog: exclusionLog,
    now: Date.now()
  });
}

// --- answers (session control) ---------------------------------------------

/**
 * The projects this service serves: the section polled them or the panel named
 * them. A request in any other project is not ours to answer — the extension
 * only speaks for the project the user is working in.
 */
function servesDirectory(directory) {
  return typeof directory === 'string' && directory !== '' && seenDirectories.has(directory);
}

/**
 * One answer, never retried. A 404 means the request settled meanwhile, in
 * the app or on another device: log it and move on, because answering it
 * again would answer a request that no longer exists.
 */
async function answer(what, call) {
  if (!serviceHost) return;
  try {
    await call();
  } catch (e) {
    const status = e && typeof e.status === 'number' ? e.status : 0;
    if (status === 404) {
      process.stderr.write('[modelselect] the ' + what + ' settled already (404); not retrying\n');
    } else {
      process.stderr.write('[modelselect] the ' + what + ' could not be answered: ' +
        messageOf(e, 'unknown error') + '\n');
    }
  }
}

// Deny-by-default permission decisions: one in-memory grant map keyed by
// session, TTL-bounded and cleared on session deletion/archival.
const permissionGate = createPermissionGate({ now: () => Date.now() });

/** The permission kind the agent asked about (never its resources/message). */
function permissionKindOf(event, content) {
  const reported = event.permission && (event.permission.kind || event.permission.type);
  if (typeof reported === 'string' && reported.trim()) return reported;
  return content && content.type === 'permission-asked' && typeof content.action === 'string'
    ? content.action : '';
}

/**
 * Project config overrides the global extension config. Only the three
 * permission keys are merged; everything else in `modelselect.json` is
 * irrelevant here.
 */
async function readPermissionConfig(directory) {
  const [project, ext] = await Promise.all([
    directory ? store.readJsonAt(directory, PERMISSION_CONFIG_FILE) : Promise.resolve(null),
    store.readExtensionConfig()
  ]);
  const merged = (ext && typeof ext === 'object' && !Array.isArray(ext))
    ? Object.assign({}, ext) : {};
  if (project && typeof project === 'object' && !Array.isArray(project)) {
    for (const key of ['sessionPermissionAllowlist', 'safeKinds', 'ttl']) {
      if (Object.prototype.hasOwnProperty.call(project, key)) merged[key] = project[key];
    }
  }
  return merged;
}

/** Allow the request once, with a message that says who allowed it. */
async function answerPermission(event, content, directory) {
  const requestId = event.permission && event.permission.requestId;
  if (!requestId) return;
  const decision = await permissionGate.decide({
    directory,
    sessionId: event.session && event.session.id,
    requestId,
    kind: permissionKindOf(event, content),
    config: await readPermissionConfig(directory)
  });
  if (!decision.allow) return;
  await answer('permission request', () => serviceHost.sessions.answerPermission(
    event.session.id,
    requestId,
    { decision: 'allow', message: PERMISSION_MESSAGE }
  ));
}

/**
 * Answer a form with the values the service holds; send a page to the session
 * instead, because a page cannot be answered from a service.
 */
async function answerQuestion(event, content, directory) {
  const kind = event.question && event.question.kind;
  const sessionId = event.session.id;
  if (kind === 'page') {
    await answer('page', () => serviceHost.sessions.send(sessionId, PAGE_MESSAGE));
    return;
  }
  if (kind !== 'form') return;
  const ask = content && content.ask;
  const formId = (event.question && event.question.id) || (ask && ask.id);
  if (!formId) return;
  const fields = ask && Array.isArray(ask.fields) ? ask.fields : [];
  const pick = await store.readSessionStatus(directory, sessionId);
  const values = computeFormValues(fields, knownValues(directory, pick));
  await answer('form', () => serviceHost.sessions.answerForm(
    sessionId,
    formId,
    values,
    formMessage(values)
  ));
}

/** The small, display-only delivery record behind a turn event. */
function deliveryFromEvent(event, content) {
  const at = typeof event.at === 'number' && Number.isFinite(event.at) ? event.at : Date.now();
  const text = (v) => String(v == null ? '' : v).trim().slice(0, DELIVERY_PREVIEW_MAX);
  if (event.type === 'permission-asked') {
    const action = content && content.type === 'permission-asked' ? text(content.action) : '';
    return { activity: 'waiting', at: at, reply: action, error: '' };
  }
  if (event.type === 'question-asked') {
    const ask = content && content.type === 'question-asked' ? content.ask : null;
    return { activity: 'waiting', at: at, reply: ask ? text(ask.title) : '', error: '' };
  }
  if (event.type === 'turn-started') {
    return { activity: 'running', at: at, reply: '', error: '' };
  }
  if (event.type === 'turn-finished') {
    const reply = content && content.type === 'turn-finished' ? text(content.reply) : '';
    return { activity: 'idle', at: at, reply: reply, error: '' };
  }
  const error = content && content.type === 'turn-failed' && content.error
    ? text(content.error.message) : '';
  return { activity: 'failed', at: at, reply: '', error: error };
}

/** One session event: record turn state, and answer asks when allowed. */
async function handleSessionEvent(bodyText) {
  const request = readSessionEventRequest(bodyText);
  if (!request) {
    return { status: 400, body: { ok: false, error: 'Not a session event of this version.' } };
  }
  const event = request.event;
  const directory = event.project ? event.project.directory : null;
  // Grants never outlive the session they were made for.
  if (event.type === 'session-deleted' || event.type === 'session-archived') {
    permissionGate.clearSession(event.session && event.session.id);
  }
  if (!servesDirectory(directory)) {
    return { status: 200, body: { ok: true } };
  }
  // Turn state is observed regardless of the answers switch: it is a read of
  // what the host already told us, not an action taken on the user's behalf.
  // An ask is recorded as waiting only while the service leaves it to the
  // user; when answers are on it settles the ask, so the turn stays running.
  const answersOn = await store.sessionAnswersEnabled();
  const recordsDelivery = TURN_EVENT_TYPES.has(event.type) ||
    (!answersOn && ASK_EVENT_TYPES.has(event.type));
  if (recordsDelivery && event.session && event.session.id) {
    try {
      await store.writeSessionDelivery(directory, event.session.id,
        deliveryFromEvent(event, request.content));
    } catch (e) {
      process.stderr.write('[modelselect] could not record delivery state: ' +
        messageOf(e, 'unknown error') + '\n');
    }
  }
  // The switch is off by default: the host keeps posting events (the manifest
  // grant is static), and every ask is dropped here unanswered.
  if (!answersOn) {
    return { status: 200, body: { ok: true } };
  }
  if (event.type === 'permission-asked') {
    await answerPermission(event, request.content, directory);
  } else if (event.type === 'question-asked') {
    await answerQuestion(event, request.content, directory);
  }
  return { status: 200, body: { ok: true } };
}

// --- HTTP -----------------------------------------------------------------

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

function authorized(req) {
  const given = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from('Bearer ' + TOKEN);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function readBody(req, max = BODY_MAX) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function projectDirectory(url) {
  const raw = url.searchParams.get('directory');
  return raw && path.isAbsolute(raw) ? raw : null;
}

/** The open session the host names on a status read (OpenChamber >= 2.9). */
function sessionOf(url) {
  const raw = url.searchParams.get('sessionId');
  return raw ? String(raw).slice(0, 200) : '';
}

function messageOf(err, fallback) {
  return String((err && err.message) || fallback || err).slice(0, 300);
}

async function handleControl(directory, body, fallbackSession = '') {
  if (!directory) return { status: 400, body: { message: 'No project is open.' } };
  let event;
  try {
    event = JSON.parse(body || '{}');
  } catch (e) {
    return { status: 400, body: { message: 'The control event is not JSON.' } };
  }
  if (!event || typeof event !== 'object' || typeof event.id !== 'string') {
    return { status: 400, body: { message: 'The control event has no id.' } };
  }
  if (event.id === 'session-enabled') {
    if (event.value !== 'on' && event.value !== 'off') {
      return { status: 400, body: { message: "Session control wants 'on' or 'off'." } };
    }
    let sid = String(event.sessionID || fallbackSession || '').slice(0, 200);
    if (!sid) {
      try {
        const newest = store.newestStatus(await store.listStatuses(store.cacheDirOf(directory)));
        sid = newest ? String(newest.sessionID || '') : '';
      } catch (e) {
        sid = '';
      }
    }
    if (!sid) {
      return { status: 409, body: { message: 'No session to control — open a session first.' } };
    }
    try {
      await store.writeSessionDisabled(directory, sid, event.value === 'off');
    } catch (e) {
      return { status: 500, body: { message: messageOf(e, 'Could not write the session disabled state.') } };
    }
    return { status: 200, body: { ok: true, sessionID: sid, disabled: event.value === 'off' } };
  }
  if (event.id === 'models-toggle' || event.id === 'exhausted-toggle') {
    const state = uiStateOf(directory);
    if (event.id === 'models-toggle') state.modelsOpen = !state.modelsOpen;
    else state.exhaustedOpen = !state.exhaustedOpen;
    return { status: 200, body: { ok: true } };
  }
  if (event.id === 'wait-arm') {
    // Arm/disarm the manual wait for a session. The host may name it on the
    // query string, the event may carry it, and the newest pick is the
    // fallback — the Work Status section always speaks about one session.
    let sid = String(event.sessionID || fallbackSession || '').slice(0, 200);
    if (!sid) {
      try {
        const newest = store.newestStatus(await store.listStatuses(store.cacheDirOf(directory)));
        sid = newest ? String(newest.sessionID || '') : '';
      } catch (e) {
        sid = '';
      }
    }
    if (!sid) {
      return { status: 409, body: { message: 'No session to wait on — open a session first.' } };
    }
    let armed;
    try {
      const current = await store.readWaitState(directory, sid);
      armed = event.value === 'off' ? false
        : event.value === 'on' ? true
          : !(current && current.armed === true);
    } catch (e) {
      armed = event.value !== 'off';
    }
    try {
      await store.writeWaitRequest(directory, sid, { armed: armed });
    } catch (e) {
      return { status: 500, body: { message: messageOf(e, 'Could not record the wait request.') } };
    }
    return { status: 200, body: { ok: true, sessionID: sid, armed: armed } };
  }
  if (event.id === 'status-refresh') {
    // Force update: drop the short chain-input cache and the routing-sync
    // throttle, then sync routing.json once when the router is on.
    chainInputs.delete(directory);
    syncAt.delete(directory);
    let syncOn = false;
    try {
      syncOn = await store.readRoutingSync(directory);
    } catch (e) {
      syncOn = false;
    }
    if (syncOn) void maybeSyncRouting(directory, true).catch(() => {});
    return { status: 200, body: { ok: true, synced: syncOn } };
  }
  if (event.id === 'tier') {
    if (!TIER_VALUES.includes(event.value)) {
      return { status: 400, body: { message: "Tier wants 'auto', 'go' or 'free'." } };
    }
    try {
      await store.setPluginOption('tier', event.value);
    } catch (e) {
      return { status: 409, body: { message: messageOf(e, 'Could not write the plugin options.') } };
    }
    return { status: 200, body: { ok: true } };
  }
  return {
    status: 400,
    body: { message: "Unknown control '" + event.id.slice(0, 40) + "'." }
  };
}

/** The settings panel's save: read-modify-write, then answer. */
async function handleConfigSave(directory, body) {
  let request;
  try {
    request = JSON.parse(body || '{}');
  } catch (e) {
    return { status: 400, body: { message: 'The save request is not JSON.' } };
  }
  if (!request || typeof request !== 'object') {
    return { status: 400, body: { message: 'The save request has no body.' } };
  }
  if (request.kind === 'plugin') {
    let saved;
    try {
      saved = await store.savePluginOptions(directory, request.values || {});
    } catch (e) {
      const status = /not valid JSON|No modelselect entry/.test(messageOf(e)) ? 409 : 500;
      return { status: status, body: { message: messageOf(e, 'Could not write the global OpenCode config.') } };
    }
    return {
      status: 200,
      body: {
        ok: true,
        entry: {
          form: saved.entry.form,
          package: saved.entry.package,
          options: publicOptions(saved.entry.options)
        }
      }
    };
  }
  if (request.kind === 'plugin-add') {
    try {
      const added = await store.addPluginEntry();
      return {
        status: 200,
        body: {
          ok: true,
          added: added.added,
          entry: {
            form: added.entry.form,
            package: added.entry.package,
            options: publicOptions(added.entry.options)
          }
        }
      };
    } catch (e) {
      const status = /not valid JSON|No modelselect entry/.test(messageOf(e)) ? 409 : 500;
      return { status: status, body: { message: messageOf(e, 'Could not write the global OpenCode config.') } };
    }
  }
  if (request.kind === 'extension') {
    try {
      const next = await store.saveExtensionConfig(directory, request.values || {});
      return { status: 200, body: { ok: true, config: next } };
    } catch (e) {
      return { status: 500, body: { message: messageOf(e, 'Could not write the extension config.') } };
    }
  }
  return { status: 400, body: { message: "Save wants kind 'plugin' or 'extension'." } };
}

// Quota provider (contributes.quota). Reports the Go quota plus the state of
// every model in the routing chains, so OpenChamber's Usage page covers the
// whole virtual provider instead of only OpenCode Go.
//
// The manifest declares `providers: ["opencode", "opencode-go"]`, so the host
// hands over the real keys OpenCode holds and the Go meters are refreshed
// live. The local snapshot stays the source for Console budgets, free-tier
// latches and the chain caches, and answers unchanged when the live call
// fails or no key arrives. The live meters are never written back over the
// plugin-owned usage-limits.json.
//
// The quota call carries no directory, so the project is the last one this
// extension was asked about (the section or the panel). The host spawns a
// service with its package folder as cwd, so cwd is never the project.
function goTokenFromCredentials(credentials) {
  try {
    const bag = credentials && typeof credentials === 'object' ? credentials : {};
    // Go first (this is Go usage), Zen as the fallback the plugin also uses.
    for (const id of ['opencode-go', 'opencode']) {
      const entry = bag[id];
      if (!entry || typeof entry !== 'object') continue;
      const token = entry.type === 'api' ? entry.key : (entry.access || entry.key);
      const clean = String(token || '').trim();
      if (clean) return clean;
    }
  } catch (e) {
    process.stderr.write('[modelselect] could not read credentials: ' + messageOf(e, 'unknown error') + '\n');
  }
  return '';
}

/** Live Go meters via the host credential; null falls back to the snapshot. */
async function fetchLiveGoMeters(token, usageUrl) {
  const key = String(token || '').trim();
  if (!key) return null;
  const now = Date.now();
  if (liveGoCache.tried && liveGoCache.token === key &&
      now - liveGoCache.at < LIVE_GO_THROTTLE_MS) {
    return liveGoCache.meters;
  }
  const impl = globalThis.fetch;
  if (typeof impl !== 'function') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LIVE_GO_TIMEOUT_MS);
  let meters = null;
  try {
    const res = await impl(String(usageUrl || DEFAULT_USAGE_URL), {
      signal: ctrl.signal,
      headers: { Authorization: 'Bearer ' + key },
    });
    if (res && res.ok) {
      const data = await res.json().catch(() => null);
      meters = goMetersFromUsage(data, Date.now());
    }
  } catch (e) {
    meters = null;
  } finally {
    clearTimeout(timer);
  }
  liveGoCache = { token: key, at: now, tried: true, meters };
  return meters;
}

/**
 * The quota request, with the SDK's wire parser first and the pre-1.0
 * `{ method }`-only body accepted as a fallback: older hosts sent no
 * credentials envelope, and refusing them would blank a working card.
 * Returns null when nothing usable arrives.
 */
function readQuotaRequest(bodyText) {
  try {
    const parsed = readQuotaProviderRequest(bodyText);
    if (parsed) return parsed;
  } catch (e) {
    // fall through to the lenient read
  }
  try {
    const raw = JSON.parse(bodyText || '{}');
    if (!raw || typeof raw !== 'object' || raw.method !== 'usage.read') return null;
    const input = raw.input && typeof raw.input === 'object' ? raw.input : {};
    return {
      method: 'usage.read',
      input: {
        credentials: input.credentials && typeof input.credentials === 'object'
          ? input.credentials
          : {},
      },
    };
  } catch (e) {
    return null;
  }
}

async function handleQuota(bodyText) {
  const request = readQuotaRequest(bodyText);
  if (!request || request.method !== 'usage.read') {
    return { ok: false, error: { message: 'Unexpected quota request.' } };
  }
  const now = Date.now();
  const directory = await store.lastProject();
  const cacheDir = directory ? store.cacheDirOf(directory) : '';
  const [usage, latch, statuses, configV2, registry, catalog, options, inventory] = await Promise.all([
    directory ? store.readUsage(directory) : null,
    directory ? store.readLatch(directory) : null,
    cacheDir ? store.listStatuses(cacheDir) : [],
    directory ? store.readConfigV2(directory) : null,
    directory ? store.readRegistry(directory) : null,
    directory ? store.readCatalog(directory) : null,
    store.storedPluginOptions(),
    directory ? store.readRuntimeInventory(directory) : null,
  ]);
  const token = goTokenFromCredentials(request.input && request.input.credentials);
  const liveGo = await fetchLiveGoMeters(
    token,
    options && (options.usageUrl || options['usage-url'])
  );
  const newest = store.newestStatus(statuses);
  const data = buildQuotaUsage({
    configV2: configV2,
    registry: registry,
    catalogConfig: catalog && catalog.config,
    usage: usage,
    latch: latch,
    status: newest ? newest.data : null,
    activeKeys: inventoryKeys(inventory, now),
    liveGo: liveGo,
    hasGoKey: Boolean(token),
    now: now,
  });
  return { ok: true, data: data };
}

/** A host automation wake; the SDK parser also performs the wire version check. */
async function handleSchedule(bodyText) {
  const run = readServiceScheduleRequest(bodyText);
  if (!run) return { status: 400, body: { message: 'Invalid schedule run.' } };
  if (!SCHEDULE_IDS.has(run.id)) {
    return { status: 200, body: { ok: true, id: run.id, handled: false } };
  }
  // A wake can start the service cold, with no /status request to seed the
  // project set; the plugin's last-project scratch file is the only memory.
  await hydrateSeenDirectories();
  await maintain();
  return { status: 200, body: { ok: true, id: run.id, handled: true } };
}

// Waits (contributes.waits, OpenChamber >= 2.7.3). The host owns the wait and
// stores the JSON `state` it hands back on every check. This service keeps no
// wait copy at all — persisted or in memory — so it can restart between
// checks without losing anything. Every answer is derived from the request
// plus a fresh read of the plugin's latch/sync files.

/**
 * One current snapshot of everything modelselect can wait on. The directory
 * comes from the wait's args when it carries one, then from the host-owned
 * `state` posted back on checks, so another project becoming "last" cannot
 * silently move a wait. lastProject is only the start-time fallback.
 */
async function readWaitLiveState(wait) {
  const args = wait && wait.args && typeof wait.args === 'object' ? wait.args : {};
  const state = wait && wait.state && typeof wait.state === 'object' ? wait.state : {};
  const argDir = [args.directory, args.projectDirectory, args.project]
    .map((v) => (typeof v === 'string' && path.isAbsolute(v) ? v : null))
    .find(Boolean);
  const stateDir = typeof state.directory === 'string' && path.isAbsolute(state.directory)
    ? state.directory : null;
  const directory = argDir || stateDir || await store.lastProject();
  const [latchData, syncOn] = await Promise.all([
    directory ? store.readLatch(directory) : Promise.resolve(null),
    directory ? store.readRoutingSync(directory) : Promise.resolve(false)
  ]);
  const now = Date.now();
  const latched = latchEntries(latchData)
    .filter((entry) => freeQuotaFresh(entry, now))
    .map((entry) => ({
      model: entry.model || '*',
      kind: entry.kind === 'rate-limit' ? 'rate-limit' : entry.kind === 'auth' ? 'auth' : 'exhaustion',
      until: Number(entry.until),
      retryInMs: Math.max(0, Number(entry.until) - now)
    }));
  return { version: 1, at: now, directory: directory, sync: Boolean(syncOn), latched: latched };
}

/**
 * Compare the state the host posted with the live read. Returns which watched
 * parts moved, or null when nothing changed. Absent state is "nothing seen
 * yet": keep waiting until the live read has something to report.
 */
function waitChange(seen, live) {
  if (!seen || typeof seen !== 'object' || Array.isArray(seen)) return null;
  const before = Array.isArray(seen.latched) ? seen.latched : [];
  const after = live.latched;
  // latchEntries follows the file's key order, not a meaningful sequence:
  // match by model so a key-order-only rewrite does not fire the wait.
  const previous = new Map(before.map((entry) => [entry && entry.model, entry]));
  const quota = before.length !== after.length || previous.size !== after.length ||
    after.some((entry) => {
      const old = previous.get(entry.model);
      return !old || old.until !== entry.until || old.kind !== entry.kind;
    });
  const sync = Boolean(seen.sync) !== live.sync;
  return quota || sync ? { quota: quota, sync: sync } : null;
}

/** The summary is the current state at answer time, never the start state. */
function waitSummary(live, change) {
  const parts = [];
  if (change.quota) {
    parts.push(live.latched.length
      ? 'Free quota changed — ' + live.latched.length + ' latch(es), next retry in ' +
        Math.ceil(Math.min.apply(null, live.latched.map((entry) => entry.retryInMs)) / 1000) + 's'
      : 'Free quota reset — no active latches');
  }
  if (change.sync) parts.push('Routing sync is ' + (live.sync ? 'on' : 'off'));
  return (parts.join('; ') || 'Wait state is current.').slice(0, WAIT_SUMMARY_MAX);
}

async function handleWaitStart(bodyText) {
  const request = readWaitStartRequest(bodyText);
  if (!request) return { status: 400, body: { message: 'Unsupported wait start request.' } };
  // Return the current state as the host's initial copy. Nothing is written:
  // the host stores it and posts it back on the next check.
  return { status: 200, body: { ok: true, state: await readWaitLiveState(request.wait) } };
}

async function handleWaitCheck(bodyText) {
  const request = readWaitCheckRequest(bodyText);
  if (!request) return { status: 400, body: { message: 'Unsupported wait check request.' } };
  // Every check re-reads the latch/sync files; no start-time copy is kept.
  const results = [];
  for (const wait of request.waits) {
    const live = await readWaitLiveState(wait);
    const change = waitChange(wait.state, live);
    if (!change) {
      results.push({ id: wait.id, fired: false, state: live });
    } else {
      results.push({ id: wait.id, fired: true, summary: waitSummary(live, change) });
    }
  }
  return { status: 200, body: { results: results } };
}

async function handle(req, res) {
  if (!authorized(req)) {
    send(res, 401, { message: 'Unauthorized.' });
    return;
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const directory = projectDirectory(url);

  if (req.method === 'GET' && url.pathname === '/health') {
    send(res, 200, { ok: true });
    return;
  }
  if (req.method === 'POST' && url.pathname === SERVICE_SCHEDULE_PATH) {
    const answer = await handleSchedule(await readBody(req));
    send(res, answer.status, answer.body);
    return;
  }
  if (url.pathname === '/status' && req.method === 'GET') {
    if (directory) {
      seenDirectories.add(directory);
      void store.rememberProject(directory);
      // The map is this service's own evidence file (not the project's
      // config): stamping it here is what lets the plugin detect OpenChamber
      // on the first turn. Routing.json is only touched by the timer and the
      // switch, never by a read.
      void store.listStatuses(store.cacheDirOf(directory))
        .then((statuses) => touchSessionMap(
          store.cacheDirOf(directory),
          statuses.map((s) => s.sessionID)
        ))
        .catch(() => {});
    }
    send(res, 200, await readView(directory, sessionOf(url)));
    return;
  }
  if (url.pathname === '/status' && req.method === 'POST') {
    const answer = await handleControl(directory, await readBody(req), sessionOf(url));
    send(res, answer.status, answer.body);
    return;
  }
  if (url.pathname === '/config' && req.method === 'GET') {
    if (!directory) {
      send(res, 400, { message: 'No project is open.' });
      return;
    }
    seenDirectories.add(directory);
    void store.rememberProject(directory);
    send(res, 200, await readConfig(directory, url.searchParams.get('session')));
    return;
  }
  if (url.pathname === '/config' && req.method === 'POST') {
    const answer = await handleConfigSave(directory, await readBody(req));
    send(res, answer.status, answer.body);
    return;
  }
  if (url.pathname === '/chain' && req.method === 'GET') {
    if (!directory) {
      send(res, 400, { message: 'No project is open.' });
      return;
    }
    const task = String(url.searchParams.get('task') || '').slice(0, 120);
    send(res, 200, await readChain(directory, task));
    return;
  }
  if (url.pathname === '/pick' && req.method === 'GET') {
    if (!directory) {
      send(res, 400, { message: 'No project is open.' });
      return;
    }
    const sessionID = String(url.searchParams.get('session') || '');
    let picked = null;
    if (sessionID) {
      picked = await store.readSessionStatus(directory, sessionID);
    } else {
      const newest = store.newestStatus(await store.listStatuses(store.cacheDirOf(directory)));
      picked = newest ? newest.data : null;
    }
    const delivery = picked ? await store.readSessionDelivery(directory, sessionID) : null;
    const summary = pickSummary(picked, Date.now(), delivery);
    if (!summary) {
      send(res, 404, { message: 'No pick for this session yet — it routes on the first turn.' });
      return;
    }
    send(res, 200, summary);
    return;
  }
  if (url.pathname === '/quota' && req.method === 'POST') {
    send(res, 200, await handleQuota(await readBody(req)));
    return;
  }
  if (req.method === 'POST' && url.pathname === WAITS_START_PATH) {
    const answer = await handleWaitStart(await readBody(req));
    send(res, answer.status, answer.body);
    return;
  }
  if (req.method === 'POST' && url.pathname === WAITS_CHECK_PATH) {
    const answer = await handleWaitCheck(await readBody(req));
    send(res, answer.status, answer.body);
    return;
  }
  if (url.pathname === SESSION_EVENTS_PATH && req.method === 'POST') {
    const result = await handleSessionEvent(await readBody(req, EVENT_BODY_MAX));
    send(res, result.status, result.body);
    return;
  }
  send(res, 404, { message: 'Not found.' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    try {
      send(res, 500, { message: String((err && err.message) || err).slice(0, 300) });
    } catch (e) {
      res.destroy();
    }
  });
});

server.on('error', (err) => fail('cannot start: ' + String((err && err.message) || err)));

async function hydrateSeenDirectories() {
  try {
    await store.pruneStaleStateFiles();
  } catch (e) {
    process.stderr.write('[modelselect] could not prune stale state files: ' + messageOf(e, 'unknown error') + '\n');
  }
  try {
    const persisted = await store.seenDirectoriesPersisted();
    persisted.forEach((d) => seenDirectories.add(d));
  } catch (e) {
    process.stderr.write('[modelselect] could not hydrate seen directories: ' + messageOf(e, 'unknown error') + '\n');
  }
  try {
    const last = await store.lastProject();
    if (last) seenDirectories.add(last);
  } catch (e) {
    process.stderr.write('[modelselect] could not read last project: ' + messageOf(e, 'unknown error') + '\n');
  }
}

hydrateSeenDirectories().then(() => {
  server.listen(PORT, '127.0.0.1', () => {
    // Refreshes are host-driven through /schedule; no timer runs while idle.
    process.stdout.write('[modelselect] listening on 127.0.0.1:' + server.address().port + '\n');
  });
});

function stop() {
  server.close(() => process.exit(0));
  // The host sends SIGTERM on uninstall/quit; never hang the shutdown.
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', stop);
process.on('SIGINT', stop);
