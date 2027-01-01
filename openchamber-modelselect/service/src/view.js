/* openchamber-modelselect — status view builder (ESM, pure).
 *
 * `contributes.statusSection.source` makes the HOST draw the Work Status
 * section: it polls `GET /status` on our local service (`./main.js`) and
 * refuses the whole answer unless it passes `guestStatusViewSchema`
 * (`@openchamber/sdk/schemas`). This module turns the project's modelselect
 * cache files into that answer and touches no I/O, so the tests can drive
 * every state without a process.
 *
 * Scope: the source contract sends `?directory=` and `?locale=`, and
 * `?sessionId=` on hosts that know the open session (OpenChamber >= 2.9).
 * With a session id the section shows that session; without one (older
 * hosts) it falls back to the newest pick in the project
 * (`status-*.json` with the greatest `updatedAt`). When the shown session
 * routed through a `modelselect/auto-*` anchor, the view also carries the
 * models chain from the first candidate up to the model actually used,
 * drawn in reverse (used first) with one colour per row state and the full
 * detail in each row's tooltip.
 *
 * Contracts (mirror plugin/src/shared/status.js — keep in sync):
 * - Status file: `<project>/.opencode/.modelselect-cache/status-<sessionID>.json`
 *   Fields: sessionID, taskType, tier, model ("provider/id"), anchor
 *   ("modelselect/auto-*" the session routed through, or null), jev, goOk
 *   (true|false|null), think (default|minimal|low|medium|high|xhigh|null),
 *   variant (manual picker override, same vocabulary | null — effective
 *   effort is variant ?? think), freeExhausted (true|false|null, 12h
 *   free-tier latch), goPercent, goLimited, budgetLimited, source,
 *   suggestOnly, limits ({context, output, source}: the effective limits of
 *   the concrete model behind the pick's alias, tokens or null), updatedAt
 *   (epoch ms).
 * - Free-tier latch: `free-quota.json` (per model, `latchEntries`).
 * - Usage snapshot: `usage-limits.json` (see plugin/src/shared/usage.js).
 * - Router-sync file: `routing-sync.json` = {"sync":true|false}; anything
 *   else means ON.
 * - Session-disabled file: `disabled-<sessionID>.json` = {"disabled":true|false}
 *   (same file the plugin's /modelselect off|on writes).
 * - Delivery file: `delivery-<sessionID>.json` (service-owned, from host turn
 *   events): `{ activity: running|idle|failed|waiting, at, reply, error }`.
 *
 * Every string is clamped to the schema's limits (ids match
 * `^[a-z][a-z0-9-]{0,39}$`), colours are theme tones only, and the session
 * on/off control lives in the header `controls` (not in a row) so it never spends any
 * of the 16-row budget.
 */
import routingShared from '../../../core/routing.js';

const { freeQuotaFresh, latchEntries } = routingShared;

const STALE_MS = 10 * 60 * 1000;
// guestStatusViewSchema: 16 rows, ids unique, control ids unique across
// the view. Latches get what is left after the fixed rows.
const ROWS_MAX = 16;
const LABEL_MAX = 60;
const VALUE_MAX = 80;
const TEXT_MAX = 200;
const NOTE_MAX = 300;
const DELIVERY_MAX = 160;

/** Static Remixicon names for the fixed rows (all match GUEST_STATUS_VIEW_ICON). */
const ICON = {
  task: 'task-line',
  tier: 'stack-line',
  model: 'cpu-line',
  think: 'brain-line',
  decision: 'lightbulb-line',
  source: 'git-branch-line',
  updated: 'time-line',
  delivery: 'pulse-line',
  // Accordion affordance: the row carrying a show/hide toggle becomes a
  // chevron that flips with the open state (the action itself is icon-only).
  'chevron-down': 'arrow-down-s-line',
  'chevron-up': 'arrow-up-s-line'
};

/** Icon-only button glyphs; the words live in the row's tooltip popover. */
const GLYPH = {
  expand: '▾',
  collapse: '▴',
  refresh: '⟳',
  arm: '⏱',
  stop: '■'
};

/** One icon per delivery activity; the row also carries its tone as a dot. */
const DELIVERY_ICON = {
  running: 'loader-4-line',
  idle: 'check-line',
  failed: 'error-warning-line',
  waiting: 'time-line',
  retrying: 'refresh-line'
};

/** Session modelselect on/off header control. */
const SESSION_ENABLED_OPTIONS = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }];

/** The plugin's tier option: `auto` follows autoPreference. */
export const TIER_OPTIONS = [
  { value: 'auto', label: 'auto' },
  { value: 'go', label: 'go' },
  { value: 'free', label: 'free' }
];

const MISSING_NOTE = 'ModelSelect plugin not in the global opencode.json(c) — ' +
  'the extension card shows the fix; only this section stays empty.';

function str(v) {
  return v == null ? '' : String(v);
}

function cut(s, max) {
  const t = str(s);
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}

/** A `value` cell: never empty (the schema requires 1+ characters). */
function value(v) {
  const s = cut(v, VALUE_MAX);
  return s || '—';
}

function label(v) {
  const s = cut(v, LABEL_MAX);
  return s || '—';
}

function capitalize(v) {
  const s = str(v);
  if (!s) return '—';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Effective Think effort: the manual variant when set, else the task default. */
function thinkLabel(status) {
  if (!status) return capitalize(null);
  if (!status.variant) return capitalize(status.think);
  const suffix = status.variant !== status.think ? ', task ' + capitalize(status.think) : '';
  return capitalize(status.variant) + ' (manual' + suffix + ')';
}

const ALLOWANCE_PLANS = { go: 'Go', 'go-plus': 'Plus', 'go-teams': 'Teams' };

function compactTokens(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (v >= 1000000) return (Math.round(v / 10000) / 100) + 'M';
  if (v >= 1000) return Math.round(v / 1000) + 'k';
  return String(v);
}

/** Caps/allowance note for the Model row's tooltip. Dollars, not tokens. */
function capsToolTip(caps) {
  if (!caps || typeof caps !== 'object') return '';
  const parts = [];
  if (typeof caps.output === 'number' && caps.output > 0) {
    parts.push('output cap ' + compactTokens(caps.output) + ' tokens/request');
  }
  const mu = caps.monthlyUsage;
  if (mu && typeof mu === 'object') {
    Object.keys(ALLOWANCE_PLANS).forEach((key) => {
      if (typeof mu[key] === 'number' && mu[key] > 0) {
        parts.push(ALLOWANCE_PLANS[key] + ' allowance $' + mu[key] + '/mo');
      }
    });
  }
  if (!parts.length) return '';
  return ' · ' + parts.join('; ') + ' — Go allowance is shared dollars, not a token budget';
}

/**
 * Effective context/completion limit note for the Model row's tooltip.
 * The row keeps the alias identity (`status.model`); only this note speaks
 * about the concrete model resolved behind it, plus which precedence layer
 * answered (`gateway` model list, local `catalog`, or `fallback`).
 */
function limitsToolTip(limits) {
  if (!limits || typeof limits !== 'object') return '';
  const parts = [];
  if (typeof limits.context === 'number' && limits.context > 0) {
    parts.push('context ' + compactTokens(limits.context) + ' tokens');
  }
  if (typeof limits.output === 'number' && limits.output > 0) {
    parts.push('completion ' + compactTokens(limits.output) + ' tokens');
  }
  if (!parts.length) return '';
  const source = str(limits.source);
  return ' · effective limit ' + parts.join(', ') + (source ? ' (' + source + ')' : '');
}

function isStale(status, now) {
  return Boolean(status && typeof status.updatedAt === 'number' &&
    now - status.updatedAt > STALE_MS);
}

/** "just now" / "4m ago" / "3h ago" / "2d ago" — the pick's age. */
export function formatAge(now, at) {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '—';
  const ms = Math.max(0, now - at);
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + 'm ago';
  const hours = Math.floor(min / 60);
  if (hours < 24) return hours + 'h ago';
  return Math.floor(hours / 24) + 'd ago';
}

/** "2h 15m" / "5m 30s" / "42s" — the latch countdown. */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return h + 'h ' + m + 'm';
  if (m > 0) return m + 'm ' + sec + 's';
  return sec + 's';
}

/** "$12.34 / $50.00" or "$12.34 / no cap" for a model's budget window. */
function budgetValue(m) {
  const spent = typeof m.spent === 'number' && Number.isFinite(m.spent)
    ? '$' + (Math.round(m.spent * 100) / 100).toFixed(2)
    : '—';
  const limit = typeof m.limit === 'number' && Number.isFinite(m.limit) && m.limit > 0
    ? '$' + (Math.round(m.limit * 100) / 100).toFixed(2)
    : 'no cap';
  return spent + ' / ' + limit;
}

/** Budget-row tone: error at/over limit, warning at/above 70%, else success. */
function budgetTone(pct) {
  if (pct === null) return 'muted';
  if (pct >= 100) return 'error';
  if (pct >= 70) return 'warning';
  return 'success';
}

/**
 * One per-model budget row: label, value, bar, tooltip.
 *
 * The id is index-based, never derived from the data: a data-derived id
 * truncates, so a long budget id or model name overran the host's 40-char
 * row-id cap and two rows could truncate onto the same id — `guestStatusViewSchema` rejects the
 * whole answer on an oversized or duplicated id, blanking the section. The
 * budget id and model name stay in `label`/`tooltip`, where there is room.
 */
function budgetRow(b, m, now, index) {
  const name = m.name || m.modelID || m.providerID || 'model';
  const rowLabel = (b.id ? b.id + ' — ' : '') + name;
  const pct = m.percent !== null ? Math.max(0, Math.min(100, Math.round(m.percent))) : null;
  const resets = typeof m.resetsAt === 'number' && m.resetsAt > 0
    ? ' — resets in ' + formatCountdown(m.resetsAt - now) : '';
  const tooltip = cut(rowLabel + ': ' + budgetValue(m) + resets, TEXT_MAX);
  const row = {
    id: 'budget-' + index,
    label: label(rowLabel),
    value: value(budgetValue(m)),
    valueTone: budgetTone(pct),
    tooltip: tooltip
  };
  if (pct !== null) {
    row.content = { kind: 'bar', value: pct, tone: budgetTone(pct) };
  }
  return row;
}

/** One line per model under each Console budget: spent/limit + progress bar. */
function budgetRows(usage, rows, now) {
  try {
    const budgets = usage && usage.budgets;
    if (!Array.isArray(budgets)) return;
    let index = 0;
    for (const b of budgets) {
      if (!b || typeof b !== 'object' || !Array.isArray(b.models)) continue;
      for (const m of b.models) {
        if (rows.length >= ROWS_MAX) return;
        rows.push(line(budgetRow(b, m, now, index)));
        index += 1;
      }
    }
  } catch (e) { /* never break the view */ }
}

/** Go tier explanation for the dot's tooltip (the iframe's icon toasts). */
function goHint(goOk) {
  if (goOk === true) return 'Go auth OK — quota available';
  if (goOk === false) return 'Go auth exhausted — quota is out';
  return 'Go quota unknown — no probe ran';
}

/**
 * The highest usable Go meter, preferring `monthly` and falling back to the
 * largest present window — same semantics as the old iframe bar. Percent is
 * clamped to 0..100 because `bar` content requires it.
 */
export function usageMonthly(usage) {
  try {
    const go = usage && usage.go;
    if (!go || typeof go !== 'object') return null;
    const usable = (m) => m && typeof m.percent === 'number' && Number.isFinite(m.percent);
    let meter = usable(go.monthly) ? go.monthly : null;
    if (!meter) {
      ['rolling', 'weekly', 'monthly'].forEach((k) => {
        const w = go[k];
        if (usable(w) && (!meter || w.percent > meter.percent)) meter = w;
      });
    }
    if (!meter) return null;
    const percent = Math.max(0, Math.min(100, meter.percent));
    return { percent, limited: Boolean(meter.limited), resetsAt: meter.resetsAt };
  } catch (e) {
    return null;
  }
}

function line(row) {
  return {
    kind: 'line',
    id: row.id,
    label: label(row.label),
    ...(row.icon ? { icon: row.icon } : {}),
    ...(row.dot ? { dot: row.dot } : {}),
    ...(row.content ? { content: row.content } : {}),
    ...(row.value != null ? { value: value(row.value) } : {}),
    ...(row.valueTone ? { valueTone: row.valueTone } : {}),
    ...(row.badge ? { badge: { label: label(row.badge.label), ...(row.badge.tone ? { tone: row.badge.tone } : {}) } } : {}),
    ...(row.tooltip ? { tooltip: cut(row.tooltip, TEXT_MAX) } : {}),
    ...(row.actions && row.actions.length ? { actions: row.actions } : {})
  };
}

function note(id, text, tone) {
  return { kind: 'note', id: id, text: cut(text, NOTE_MAX), ...(tone ? { tone: tone } : {}) };
}

// The chat anchors whose sessions get the chain status. auto-small is
// deliberately out: it serves stateless utility calls, not the chat's chain.
const AUTO_ANCHOR_RE = /^modelselect\/auto-(free-first|go-first|rosetta)$/;
// Chain rows (the used one included) plus at most one "+N earlier" note.
const CHAIN_ROWS_MAX = 8;

/** The auto-* anchor of a status, or '' when the session is not in auto mode. */
function autoAnchor(status) {
  const anchor = status && typeof status.anchor === 'string' ? status.anchor : '';
  return AUTO_ANCHOR_RE.test(anchor) ? anchor : '';
}

function anchorId(anchor) {
  return str(anchor).replace(/^modelselect\//, '');
}

/** Per-session failed refs by ref, for the tooltip's retry reason. */
function failedMap(list) {
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((entry) => {
    if (entry && typeof entry.ref === 'string' && entry.ref) map.set(refKey(entry.ref), entry);
  });
  return map;
}

/**
 * The comparison key for refs: provider folds case, model id does not
 * (mirrors the plugin's normalizeRef). The failed-ref ledger is normalized,
 * the chain's refs come from the registry as written.
 */
function refKey(ref) {
  const s = str(ref).trim();
  const i = s.indexOf('/');
  return i < 0 ? s.toLowerCase() : s.slice(0, i).toLowerCase() + '/' + s.slice(i + 1);
}

const NEW_TASK_TYPES = ['tts', 'speech', 'embedding', 'music', 'decision', 'router',
  'tool-call', 'image', 'video', 'transcription'];

function taskRow(snap, rows) {
  const status = snap.status;
  const known = Array.isArray(snap.knownTypes) ? snap.knownTypes.slice() : [];
  NEW_TASK_TYPES.forEach((t) => { if (known.indexOf(t) === -1) known.push(t); });
  const unlisted = Boolean(known.length && status.taskType && known.indexOf(status.taskType) === -1);
  rows.push(line({ id: 'task', label: 'Task', icon: ICON.task, value: status.taskType || '—',
    ...(unlisted ? { badge: { label: 'unlisted task', tone: 'warning' } } : {}),
    ...(unlisted ? { tooltip: 'This task type is not in the plugin model config.' } : {}) }));
}

function tierRow(snap, rows) {
  const status = snap.status;
  // The tier is the one option worth changing without the panel: the
  // service writes it to the global config and reloads OpenCode. The row's
  // value is the tier the last turn used; the control shows the stored
  // option, so the tooltip names both.
  rows.push(line({ id: 'tier', label: 'Tier', icon: ICON.tier, value: status.tier || '—',
    ...(snap.tierOption ? {
      actions: [{
        kind: 'select',
        id: 'tier',
        label: 'Tier',
        value: snap.tierOption,
        options: TIER_OPTIONS
      }]
    } : {}),
    tooltip: cut(goHint(status.goOk) + ' · last pick used ' + (status.tier || 'unknown') +
      (snap.tierOption
        ? ' · the control sets the plugin tier option (' + snap.tierOption + '; auto = autoPreference)'
        : ''), TEXT_MAX) }));
}

function modelRow(snap, rows) {
  const status = snap.status;
  rows.push(line({ id: 'model', label: 'Model', icon: ICON.model, value: status.model || '—',
    ...(status.suggestOnly ? { badge: { label: 'suggest only', tone: 'info' } } : {}),
    tooltip: (status.suggestOnly ? 'Suggest-only trial mode — the pick is logged but never applied. ' : '') +
      str(status.model) + limitsToolTip(status.limits) + capsToolTip(snap.pickedCaps) }));
}

function thinkRow(snap, rows) {
  const status = snap.status;
  rows.push(line({ id: 'think', label: 'Think', icon: ICON.think, value: thinkLabel(status),
    tooltip: 'Effective effort' + (status.variant ? ' (manual override)' : ' (task default)') }));
}

function decisionRow(snap, rows) {
  rows.push(line({ id: 'decision', label: 'Decision', icon: ICON.decision, value: snap.status.decision || '—' }));
}

function sourceRow(snap, rows) {
  rows.push(line({ id: 'source', label: 'Source', icon: ICON.source, value: snap.status.source || '—' }));
}

/**
 * The manual wait, always drawn so the section can arm one: idle it offers
 * the arm button, armed it carries the remaining cap plus the stop action.
 * The plugin owns `wait-<sessionID>.json`; this row only renders what it
 * published (no file -> idle).
 */
function waitRow(snap, rows) {
  if (rows.length >= ROWS_MAX) return;
  const wait = snap.wait && typeof snap.wait === 'object' ? snap.wait : null;
  const armed = Boolean(wait && wait.armed === true);
  const until = Number(wait && (wait.until ?? wait.deadline));
  const restarting = armed && wait.phase === 'restarting';
  const left = armed && Number.isFinite(until) ? Math.max(0, until - snap.now) : null;
  const target = wait && wait.ref ? String(wait.ref) : 'any model in the session chain';
  rows.push(line({
    id: 'wait',
    label: 'Wait',
    icon: 'timer-line',
    ...(armed ? { dot: restarting ? 'info' : 'warning' } : {}),
    value: !armed
      ? 'idle'
      : restarting
        ? 'restarting'
        : left !== null
          ? formatCountdown(left) + ' left'
          : 'armed',
    actions: [{
      kind: 'button',
      id: 'wait-arm',
      label: armed ? GLYPH.stop : GLYPH.arm,
      variant: 'outline'
    }],
    tooltip: cut(
      (armed
        ? 'Waiting for ' + target + (left !== null ? ' · cap in ' + formatCountdown(left) : '') +
          (restarting ? ' · restart queued, watching for the result' : '')
        : 'No wait armed.') +
      ' · ' + (armed ? GLYPH.stop + ' Stop the wait' : GLYPH.arm + ' Arm a wait (default 12h; wakes at the next free window)') +
      ' · a wait also stops on a new prompt, a model switch or a disposed session.',
      TEXT_MAX)
  }));
}

function updatedRow(snap, rows) {
  const status = snap.status;
  const stale = isStale(status, snap.now);
  rows.push(line({
    id: 'updated',
    label: 'Updated',
    icon: ICON.updated,
    value: formatAge(snap.now, status.updatedAt),
    ...(stale ? { badge: { label: 'last known', tone: 'warning' } } : {}),
    actions: [{
      kind: 'button',
      id: 'status-refresh',
      label: GLYPH.refresh,
      variant: 'outline'
    }],
    tooltip: 'Session ' + (snap.sessionID || 'unknown') + ' · ' +
      (typeof status.updatedAt === 'number' ? new Date(status.updatedAt).toISOString() : 'no timestamp') +
      ' · ' + GLYPH.refresh + ' Force update re-reads the routing inputs and syncs routing.json when the router is on.' +
      (stale ? ' The pick has not been rewritten for a while (stale by design outside routed turns).' : '')
  }));
}

/**
 * One chain row's state: the used model wins, then a ref the session actually
 * failed on, then the preview's own verdict. Tone is the colour the host draws
 * on the value, so a row reads at a glance and its tooltip explains; the
 * reason is never repeated as a badge next to the row.
 */
function chainState(entry, ctx) {
  const model = refKey(entry && entry.model);
  if (model && model === ctx.used) {
    return { word: 'used', tone: 'success', why: ctx.anchor ? anchorId(ctx.anchor) : 'routed' };
  }
  const fail = ctx.failed.get(model);
  if (fail) {
    const retry = Number(fail.until) > ctx.now ? ' · retry in ' + formatCountdown(Number(fail.until) - ctx.now) : '';
    return { word: 'failed', tone: 'error', why: fail.reason + retry };
  }
  const reason = str(entry && entry.reason);
  if (entry && entry.status === 'excluded') {
    const hard = /latched|rate-limited|quota|spent|inventory/i.test(reason);
    return { word: 'blocked', tone: hard ? 'error' : 'warning', why: reason || 'excluded' };
  }
  if (entry && entry.status === 'standby') {
    return { word: 'standby', tone: 'info', why: reason || 'next failover' };
  }
  if (entry && entry.status === 'pick') {
    return { word: 'skipped', tone: 'warning', why: 'preview pick, not the one used' };
  }
  return { word: 'candidate', tone: 'muted', why: reason };
}

/** The used row's tooltip names the concrete model, its rank, and Jev only. */
function usedDetail(snap, rank, len) {
  const status = snap.status;
  const bits = [];
  bits.push(str(status.model) || '—');
  if (rank >= 0 && len > 0) bits.push('#' + (rank + 1) + '/' + len);
  bits.push('Decision ' + (status.decision || '—'));
  return bits.join(' · ') + limitsToolTip(status.limits) + capsToolTip(snap.pickedCaps);
}

/**
 * A compact, copy-ready slice of the plugin's redacted exclusion log for a
 * row's hover tooltip. The panel's Models tab shows the whole multi-line log;
 * the status row can only afford one line, so this keeps the HTTP status, the
 * cause and the newest provider message. Rows without persisted evidence get
 * nothing — their short `reason` already says enough.
 */
function errorLogDetail(entry) {
  if (!entry || (!entry.logText && !entry.exclusion && !(entry.latch && str(entry.latch.detail).trim()))) return '';
  const lines = str(entry.logText).split('\n').map((s) => str(s).trim()).filter(Boolean);
  const field = (name) => {
    const prefix = name + ':';
    for (const l of lines) if (l.indexOf(prefix) === 0) return l.slice(prefix.length).trim();
    return '';
  };
  const bits = [];
  const http = field('status');
  if (http) bits.push(http);
  const cause = field('cause');
  if (cause) bits.push(cut(cause, 70));
  const message = field('message');
  if (message) bits.push(cut(message, 70));
  const latchDetail = entry.latch && str(entry.latch.detail).trim();
  if (latchDetail && bits.indexOf(latchDetail) === -1) bits.push(cut(latchDetail, 70));
  return bits.length ? ' · log: ' + bits.join(' · ') : '';
}

/** Words behind an icon-only toggle, shown in the accordion header's tooltip. */
function toggleTip(toggle) {
  if (!toggle) return '';
  return toggle.open
    ? ' · ' + GLYPH.collapse + ' Hide list'
    : ' · ' + GLYPH.expand + ' Show all ' + toggle.total + ' chain models';
}

/** The rank/cost/capability detail behind one non-used chain row. */
function chainDetail(entry, rank, state) {
  const bits = ['#' + (rank + 1)];
  if (state.why) bits.push(state.why);
  if (entry.side) bits.push(entry.side === 'free' ? 'free tier' : 'Go tier');
  if (typeof entry.score === 'number') bits.push('score ' + entry.score);
  if (typeof entry.cost === 'number') bits.push('$' + entry.cost + '/1M');
  if (typeof entry.context === 'number' && entry.context > 0) {
    bits.push(compactTokens(entry.context) + ' ctx');
  }
  if (typeof entry.output === 'number' && entry.output > 0) {
    bits.push(compactTokens(entry.output) + ' out');
  }
  const modelTypes = Array.isArray(entry.modelTypes) ? entry.modelTypes
    : (Array.isArray(entry.model_types) ? entry.model_types : null);
  if (modelTypes && modelTypes.length) {
    bits.push('types ' + modelTypes.join(','));
  }
  const modalities = Array.isArray(entry.modalities) ? entry.modalities : null;
  if (modalities && modalities.length) {
    bits.push('mods ' + modalities.join(','));
  }
  if (entry.bar && entry.bar.label) {
    bits.push(entry.bar.label.replace(/^PICK · /, ''));
  }
  return bits.join(' · ');
}

function chainRow(entry, rank, index, ctx, len, toggle) {
  entry = entry || {};
  const state = chainState(entry, ctx);
  const used = refKey(entry.model) === ctx.used;
  // An accordion header carries a chevron; the icon-less rows keep their
  // model/source glyph. The toggle itself is icon-only, its words in the tip.
  const header = Boolean(toggle);
  const icon = header
    ? (toggle.open ? ICON['chevron-up'] : ICON['chevron-down'])
    : (used ? ICON.model : ICON.source);
  const detail = cut((used ? usedDetail(ctx.snap, rank, len) : chainDetail(entry, rank, state)) +
    errorLogDetail(entry) + toggleTip(toggle), TEXT_MAX);
  return line({
    id: 'chain-' + index,
    label: '#' + (rank + 1) + ' ' + str(entry.model),
    icon: icon,
    value: state.word,
    valueTone: state.tone,
    ...(used && state.why ? { badge: { label: state.why, tone: state.tone } } : {}),
    tooltip: detail
  });
}

/**
 * Chain status for an auto-* session: the preview chain from the first
 * candidate up to the model actually used, shown in reverse (used first).
 * A session whose used model is not in the preview keeps one used row.
 */
function chainRows(snap, rows, anchor) {
  const status = snap.status;
  const used = str(status.model);
  const view = snap.chainView;
  const list = view && view.found && Array.isArray(view.chain) ? view.chain : [];
  const ctx = {
    snap: snap,
    used: refKey(used),
    anchor: anchor,
    now: snap.now,
    failed: failedMap(snap.failedRefs)
  };
  let index = -1;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] && refKey(list[i].model) === ctx.used) { index = i; break; }
  }
  if (index >= 0) {
    const segment = [];
    for (let i = index; i >= 0; i -= 1) segment.push({ entry: list[i], rank: i });
    // The used model is the list's title: closed it is the only row, open it
    // reveals the earlier candidates (capped at CHAIN_ROWS_MAX).
    const open = Boolean(snap.ui && snap.ui.modelsOpen);
    const shown = open ? segment.slice(0, CHAIN_ROWS_MAX) : segment.slice(0, 1);
    const toggle = segment.length > 1 ? { open: open, total: segment.length } : null;
    const start = rows.length;
    shown.forEach((item, i) => rows.push(chainRow(item.entry, item.rank, i, ctx, list.length, i === 0 ? toggle : null)));
    if (toggle) {
      rows[start].actions = [{
        kind: 'button',
        id: 'models-toggle',
        label: open ? GLYPH.collapse : GLYPH.expand,
        variant: 'outline'
      }];
    }
    const hidden = segment.length - shown.length;
    if (open && hidden > 0) {
      rows.push(note('chain-more', '+' + hidden + ' earlier candidate' + (hidden === 1 ? '' : 's') + ' not shown', 'muted'));
    }
    return;
  }
  rows.push(line({
    id: 'model',
    label: used || '—',
    icon: ICON.model,
    dot: 'success',
    value: anchorId(anchor),
    badge: { label: 'auto', tone: 'accent' },
    tooltip: cut(usedDetail(snap, -1, 0), TEXT_MAX)
  }));
}

function statusRows(snap, rows) {
  const anchor = autoAnchor(snap.status);
  taskRow(snap, rows);
  tierRow(snap, rows);
  deliveryRow(snap, rows);
  if (anchor) {
    chainRows(snap, rows, anchor);
  } else {
    modelRow(snap, rows);
    thinkRow(snap, rows);
    decisionRow(snap, rows);
    sourceRow(snap, rows);
  }
  updatedRow(snap, rows);
  waitRow(snap, rows);
}

/** The current event-derived line, or '' before the first turn event. */
function deliveryLine(delivery) {
  if (!delivery || typeof delivery !== 'object') return '';
  const activity = str(delivery.activity);
  if (['running', 'idle', 'failed', 'waiting'].indexOf(activity) === -1) return '';
  const detail = activity === 'failed' ? str(delivery.error) : str(delivery.reply);
  return cut(activity + (detail ? ' — ' + detail : ''), DELIVERY_MAX);
}

/**
 * Delivery activity with the retry layer on top: a running turn that already
 * has a failed ref inside its retry window reads as `retrying`, with the ref
 * and countdown in the row detail.
 */
function deliveryState(snap) {
  const activity = str(snap.delivery && snap.delivery.activity);
  if (activity !== 'running') return { activity: activity, retry: null };
  const now = typeof snap.now === 'number' ? snap.now : Date.now();
  const retry = (Array.isArray(snap.failedRefs) ? snap.failedRefs : [])
    .filter((entry) => entry && Number(entry.until) > now)
    .sort((a, b) => Number(a.until) - Number(b.until))[0] || null;
  return retry ? { activity: 'retrying', retry: retry } : { activity: activity, retry: null };
}

/** One Delivery row; absent entirely until a host turn event arrives. */
function deliveryRow(snap, rows) {
  const lineText = deliveryLine(snap.delivery);
  if (!lineText || rows.length >= ROWS_MAX) return;
  const state = deliveryState(snap);
  const activity = state.activity;
  const at = typeof snap.delivery.at === 'number' && Number.isFinite(snap.delivery.at)
    ? snap.delivery.at : null;
  const tone = activity === 'failed' ? 'error'
    : activity === 'idle' ? 'success'
    : activity === 'waiting' || activity === 'retrying' ? 'warning'
    : 'info';
  const detail = state.retry
    ? 'retrying ' + (state.retry.ref || 'a failed model') +
      ' · retry in ' + formatCountdown(Number(state.retry.until) - snap.now)
    : lineText;
  rows.push(line({
    id: 'delivery',
    label: 'Delivery',
    icon: DELIVERY_ICON[activity] || ICON.delivery,
    dot: tone,
    value: activity,
    valueTone: tone,
    tooltip: 'Host session event' + (at ? ' at ' + new Date(at).toISOString() : '') +
      ' · ' + detail
  }));
}

/** Human name for a latch kind, shared by the Exhausted row and its details. */
function latchKindLabel(entry) {
  return entry.kind === 'rate-limit' ? 'Rate limited'
    : entry.kind === 'auth' ? 'Auth rejected'
    : entry.kind === 'paid-limit' ? 'Paid limit'
    : 'Free tier exhausted';
}

/**
 * One generic Exhausted row for every fresh latch. Closed it only says how
 * many there are; its toggle opens one detail note per latch, each with the
 * live countdown recomputed on every poll (the service is the clock).
 */
function exhaustedRow(snap, rows, fresh) {
  if (!fresh.length || rows.length >= ROWS_MAX) return;
  const open = Boolean(snap.ui && snap.ui.exhaustedOpen);
  const next = Math.min.apply(null, fresh.map((entry) => Number(entry.until)));
  const kinds = fresh.map((entry) => latchKindLabel(entry) +
    (entry.model ? ' ' + entry.model : '')).join(' · ');
  rows.push(line({
    id: 'exhausted',
    label: 'Exhausted',
    icon: open ? ICON['chevron-up'] : ICON['chevron-down'],
    dot: 'warning',
    value: String(fresh.length),
    actions: [{
      kind: 'button',
      id: 'exhausted-toggle',
      label: open ? GLYPH.collapse : GLYPH.expand,
      variant: 'outline'
    }],
    tooltip: cut(kinds + ' · next retry in ' + formatCountdown(next - snap.now) +
      ' · ' + (open ? GLYPH.collapse + ' Hide details' : GLYPH.expand + ' Show details'), TEXT_MAX)
  }));
  if (!open) return;
  fresh.forEach((entry, index) => {
    if (rows.length >= ROWS_MAX) return;
    const detail = str(entry.detail).trim();
    const text = latchKindLabel(entry) + (entry.model ? ' — ' + entry.model : '') +
      ' — retry in ' + formatCountdown(Number(entry.until) - snap.now) +
      (detail ? ' · ' + detail : '');
    rows.push(note('exhausted-' + index, text, 'warning'));
  });
}

/**
 * One pick, as the background action's toast shows it: the fields plus a
 * single line to copy. `null` without a status file.
 */
export function pickSummary(status, now, delivery) {
  if (!status) return null;
  const at = typeof now === 'number' ? now : Date.now();
  const parts = [
    status.taskType || 'task?',
    status.tier || 'tier?',
    status.model || 'no model',
    thinkLabel(status)
  ];
  if (status.suggestOnly) parts.push('suggest only');
  parts.push(formatAge(at, status.updatedAt));
  if (isStale(status, at)) parts.push('last known');
  const deliveryText = deliveryLine(delivery);
  if (deliveryText) parts.push(deliveryText);
  return {
    text: parts.join(' · '),
    delivery: deliveryText,
    taskType: str(status.taskType),
    tier: str(status.tier),
    model: str(status.model),
    think: thinkLabel(status),
    decision: str(status.decision),
    source: str(status.source),
    suggestOnly: Boolean(status.suggestOnly),
    updatedAt: typeof status.updatedAt === 'number' ? status.updatedAt : null,
    stale: isStale(status, at)
  };
}

/**
 * Build the `GuestStatusView` for one read.
 *
 * `snap`:
 * - `now` epoch ms
 * - `directory` the Work Status project, or null
 * - `status` the newest parsed status file (or null), `sessionID`, `found`
 * - `knownTypes` task-type names from `model-config-cache.json`
 * - `pickedCaps` `{ output, monthlyUsage }` of the picked model (or null)
 * - `sync` router-sync switch (default true)
 * - `freeQuota`, `usage` parsed files (or null)
 * - `globalEntry` `{ checked, entry }` plugin-presence probe
 * - `tierOption` the plugin's stored `tier` option (or null when there is no
 *   entry) — present turns the Tier row into a select control
 * - `delivery` the service's event-derived record for the newest pick's session
 * - `ui` `{ modelsOpen, exhaustedOpen }` toggle state kept by the service
 */
export function buildView(snap) {
  const now = typeof snap.now === 'number' ? snap.now : Date.now();
  const rows = [];

  if (!snap.directory) {
    rows.push(note('no-project', 'Open a project to see the model pick.', 'muted'));
    return { rows: rows };
  }

  if (!snap.found) {
    if (snap.globalEntry && snap.globalEntry.entry) {
      rows.push(note('no-pick', 'No pick yet — the plugin routes on the first turn of a session.', 'muted'));
    } else {
      rows.push(note('plugin-missing', MISSING_NOTE, 'error'));
    }
  } else if (snap.status) {
    statusRows(snap, rows);
  }

  const sessionDisabled = snap.sessionDisabled === true;
  const sessionKnown = Boolean(snap.sessionID);
  const sessionRow = line({
    id: 'session-state',
    label: 'Modelselect',
    icon: 'toggle-line',
    dot: !sessionKnown ? 'muted' : (sessionDisabled ? 'warning' : 'success'),
    value: sessionKnown
      ? (sessionDisabled ? 'Off for this session' : 'On for this session')
      : 'No session',
    valueTone: !sessionKnown ? 'muted' : (sessionDisabled ? 'warning' : 'success'),
    tooltip: sessionKnown
      ? (sessionDisabled
        ? 'Modelselect is disabled for this session. Use the control to turn it back on.'
        : 'Modelselect is enabled for this session. Use the control to turn it off.')
      : 'Open a session to control modelselect for it.'
  });
  const waitIdx = rows.findIndex((row) => row && row.id === 'wait');
  if (waitIdx >= 0) rows.splice(waitIdx, 0, sessionRow);
  else rows.push(sessionRow);

  // Per-model Console budget windows: spent / limit + progress bar.
  budgetRows(snap.usage, rows, now);

  // Fresh latches are folded into one generic "Exhausted N" row: the details
  // (kind, model, countdown) live behind its toggle, so many latches never
  // spend the 16-row budget one note each.
  const fresh = latchEntries(snap.freeQuota).filter((entry) => freeQuotaFresh(entry, now));
  exhaustedRow(snap, rows, fresh);

  // Session on/off replaces the old router-sync control.
  return {
    rows: rows.slice(0, ROWS_MAX),
    controls: [{
      kind: 'select',
      id: 'session-enabled',
      label: 'Modelselect',
      value: sessionDisabled ? 'off' : 'on',
      options: SESSION_ENABLED_OPTIONS
    }]
  };
}

export { MISSING_NOTE, STALE_MS, ROWS_MAX, budgetRows };
