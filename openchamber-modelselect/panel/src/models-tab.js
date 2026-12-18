/* openchamber-modelselect — Models tab: the chain the saved configuration
 * would use for a task type, in order, with the reason each row is usable or
 * excluded.
 *
 * The chain is computed by the service (`GET /chain`) with the same core the
 * plugin and the status section use, so there is one implementation of the
 * resolution and one place that reads the latch and the usage snapshot. The
 * panel only paints.
 */
import { el, str, clearNode, svgIcon, MEDIA_TIPS, MEDIA_ICON_FOR, toPromise, noop } from './dom.js';
import { errText } from './api.js';
import { mkSelect } from './fields.js';
import exclusionShared from '../../../core/exclusion-log.js';

const { exclusionGateLabel } = exclusionShared;

function typeOptions(types) {
  const seen = {};
  types.forEach((t) => { seen[t] = true; });
  seen.generic = true; // plugin fallback type — always selectable
  return Object.keys(seen).map((t) => ({ id: t, label: t }));
}

function formatCost(v) {
  return '$' + (Math.round(v * 100) / 100).toFixed(2);
}

function formatCtx(v) {
  if (v >= 1000000) return (Math.round(v / 10000) / 100) + 'M';
  if (v >= 1000) return Math.round(v / 1000) + 'k';
  return String(v);
}

const ALLOWANCE_PLANS = { go: 'Go', 'go-plus': 'Plus', 'go-teams': 'Teams' };

/** Go's per-model monthly limits, in dollars — not a token budget. */
function formatAllowance(mu) {
  if (!mu || typeof mu !== 'object') return '';
  const parts = Object.keys(ALLOWANCE_PLANS)
    .filter((k) => typeof mu[k] === 'number' && mu[k] > 0)
    .map((k) => ALLOWANCE_PLANS[k] + ' $' + mu[k]);
  return parts.length ? 'allow ' + parts.join(' / ') : '';
}

function initialTask(types, options, sessionTask) {
  const preferredSession = str(sessionTask);
  if (preferredSession && types.indexOf(preferredSession) >= 0) return preferredSession;
  const preferred = str(options && (options.defaultTaskType || options['default-task-type']));
  if (preferred && types.indexOf(preferred) >= 0) return preferred;
  if (types.indexOf('generic') >= 0) return 'generic';
  return types[0] || '';
}

function toast(ctx, message) {
  return toPromise(function () {
    return ctx.toast ? ctx.toast({ kind: 'info', message: message }) : null;
  }).then(noop, noop);
}

function modalityIcons(row, right, ctx) {
  (row.modalities || []).forEach((mod) => {
    const ico = el('span', 'mp-mo-ico');
    const tip = MEDIA_TIPS[mod] || ('Supports ' + mod);
    if (MEDIA_ICON_FOR[mod]) ico.appendChild(svgIcon(MEDIA_ICON_FOR[mod], ''));
    else ico.textContent = mod;
    try { ico.setAttribute('title', tip); } catch (e) { /* title is best-effort */ }
    try { ico.style.cursor = 'pointer'; } catch (e) { /* cursor is best-effort */ }
    ico.addEventListener('click', () => { toast(ctx, tip); });
    right.append(ico);
  });
  const modelTypes = row.modelTypes || row.model_types || [];
  (Array.isArray(modelTypes) ? modelTypes : []).forEach((mod) => {
    const ico = el('span', 'mp-mo-ico mp-mo-type');
    const tip = MEDIA_TIPS[mod] || ('Model type: ' + mod);
    if (MEDIA_ICON_FOR[mod]) ico.appendChild(svgIcon(MEDIA_ICON_FOR[mod], ''));
    else ico.textContent = mod;
    try { ico.setAttribute('title', tip); } catch (e) { /* title is best-effort */ }
    try { ico.style.cursor = 'pointer'; } catch (e) { /* cursor is best-effort */ }
    ico.addEventListener('click', () => { toast(ctx, tip); });
    right.append(ico);
  });
}

function isoTime(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : '';
}

function gateLabel(gate) {
  return exclusionGateLabel(gate);
}

/** The plain-text log the copy button hands over: the service's log when the
 * plugin recorded one, otherwise the cause + latch facts the row already has. */
function exclusionText(row) {
  if (row.logText) return row.logText;
  const lines = ['model: ' + row.model];
  lines.push('cause: ' + (row.reason || 'excluded'));
  if (row.gate) lines.push('gate: ' + gateLabel(row.gate));
  if (row.latch) {
    if (row.latch.kind) lines.push('latch: ' + row.latch.kind);
    if (row.latch.detail) lines.push('detail: ' + row.latch.detail);
    if (row.latch.at) lines.push('detected: ' + isoTime(row.latch.at));
    if (row.latch.until) lines.push('expires: ' + isoTime(row.latch.until));
  }
  return lines.join('\n');
}

/** Clipboard write with a hidden-textarea fallback; resolves true on success. */
function copyText(text) {
  const fallback = () => {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand ? document.execCommand('copy') : false;
      document.body.removeChild(area);
      return Promise.resolve(Boolean(ok));
    } catch (e) {
      return Promise.resolve(false);
    }
  };
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function') {
      return toPromise(() => navigator.clipboard.writeText(text)).then(() => true, fallback);
    }
  } catch (e) { /* fall through to the textarea */ }
  return fallback();
}

function addDetail(row, key, value, grid) {
  if (value === '' || value === null || value === undefined) return;
  const k = el('span', 'mp-mo-detail-key');
  k.textContent = key;
  const v = el('span', 'mp-mo-detail-val');
  v.textContent = String(value);
  grid.append(k, v);
}

/** The exclusion detail: structured cause first, then the redacted log. */
function exclusionDetail(row, ctx) {
  const detail = el('div', 'mp-mo-detail');
  const grid = el('div', 'mp-mo-detail-grid');
  addDetail(row, 'cause', row.reason || 'excluded', grid);
  addDetail(row, 'gate', gateLabel(row.gate), grid);
  if (row.latch) {
    addDetail(row, 'latch', row.latch.kind, grid);
    addDetail(row, 'detail', row.latch.detail, grid);
    addDetail(row, 'latched at', isoTime(row.latch.at), grid);
    addDetail(row, 'retry at', isoTime(row.latch.until), grid);
  }
  if (row.exclusion) {
    addDetail(row, 'status', row.exclusion.status !== null && row.exclusion.status !== undefined
      ? 'HTTP ' + row.exclusion.status : '', grid);
    addDetail(row, 'events', row.exclusion.count, grid);
    addDetail(row, 'logged at', isoTime(row.exclusion.at), grid);
    addDetail(row, 'expires', isoTime(row.exclusion.until), grid);
  }
  detail.append(grid);

  if (row.logText || row.latch || row.exclusion) {
    const log = el('pre', 'mp-mo-log');
    log.textContent = exclusionText(row);
    detail.append(log);
  }

  const copy = el('button', 'mp-mo-copy');
  copy.type = 'button';
  copy.textContent = 'Copy log';
  copy.addEventListener('click', () => {
    copyText(exclusionText(row)).then((ok) => {
      toast(ctx, ok ? 'Log copied' : 'Could not copy the log');
    });
  });
  detail.append(copy);
  return detail;
}

function modelRow(row, ctx, expanded) {
  const key = row.model;
  const wrap = el('div', 'mp-mo' + (row.status === 'excluded' ? ' excluded' : ''));
  const head = el('div', 'mp-mo-head');
  const name = el('span', 'mp-mo-name');
  name.textContent = row.model;
  head.append(name);
  const right = el('span', 'mp-mo-right');
  modalityIcons(row, right, ctx);
  if (row.status === 'pick') {
    const pick = el('span', 'mp-mo-pick');
    pick.textContent = 'PICK';
    right.append(pick);
  } else if (row.status === 'standby') {
    const standby = el('span', 'oc-sdk-field-note');
    standby.textContent = row.reason || 'failover';
    right.append(standby);
  } else if (row.status === 'excluded' && row.reason) {
    const why = el('span', 'mp-mo-why');
    why.textContent = row.reason;
    right.append(why);
  }
  let detail = null;
  if (row.status === 'excluded') {
    const isOpen = () => expanded.has(key);
    const whyBtn = el('button', 'mp-mo-whybtn');
    whyBtn.type = 'button';
    whyBtn.appendChild(svgIcon('alert', ''));
    const paintBtn = () => {
      try {
        whyBtn.setAttribute('aria-label', isOpen() ? 'Hide exclusion detail' : 'Why excluded');
        whyBtn.setAttribute('aria-expanded', String(isOpen()));
        whyBtn.setAttribute('title', isOpen() ? 'Hide exclusion detail' : 'Why excluded');
      } catch (e) { /* labels are best-effort */ }
    };
    whyBtn.addEventListener('click', () => {
      if (isOpen()) expanded.delete(key); else expanded.add(key);
      if (detail) detail.hidden = !isOpen();
      wrap.className = 'mp-mo excluded' + (isOpen() ? ' open' : '');
      paintBtn();
    });
    paintBtn();
    right.append(whyBtn);
  }
  head.append(right);
  wrap.append(head);

  const bits = [row.provider];
  if (row.context !== null) bits.push(formatCtx(row.context) + ' ctx');
  if (row.output !== null && row.output !== undefined) bits.push(formatCtx(row.output) + ' out');
  bits.push('score ' + (row.score === null ? '—' : row.score));
  if (row.cost !== null) {
    let costBit = formatCost(row.cost) + '/1M';
    if (row.inputCost !== null && row.outputCost !== null) {
      costBit += ' (in ' + formatCost(row.inputCost) + ' / out ' + formatCost(row.outputCost) + ')';
    }
    bits.push(costBit);
  } else {
    bits.push('cost unknown');
  }
  const allowance = formatAllowance(row.monthlyUsage);
  if (allowance) bits.push(allowance);
  const meta = el('div', 'mp-mo-meta');
  meta.textContent = bits.join(' · ');
  if (allowance) {
    try {
      meta.setAttribute('title', 'Go monthly allowance if this is the only model used (' +
        allowance + '). This is a shared dollar allowance, not a token budget; ' +
        'the bar shows the live quota percentage.');
    } catch (e) { /* title is best-effort */ }
  }
  wrap.append(meta);

  const barState = row.bar || { pct: 45, tone: 'muted', label: '' };
  const barWrap = el('div', 'mp-mo-barwrap');
  const bar = el('div', 'mp-mo-bar');
  const fill = el('div', 'mp-mo-fill ' + barState.tone);
  fill.style.width = barState.pct + '%';
  try { fill.setAttribute('data-tone', barState.tone); } catch (e) { /* tone is best-effort */ }
  bar.append(fill);
  barWrap.append(bar);
  const barLabel = el('span', 'mp-mo-barlabel');
  barLabel.textContent = barState.label;
  barWrap.append(barLabel);
  wrap.append(barWrap);
  if (row.latchText) {
    const latch = el('div', 'mp-mo-latch');
    latch.textContent = row.latchText;
    wrap.append(latch);
  }
  if (row.status === 'excluded') {
    detail = exclusionDetail(row, ctx);
    detail.hidden = !expanded.has(key);
    if (!detail.hidden) wrap.className = 'mp-mo excluded open';
    wrap.append(detail);
  }
  return wrap;
}

/** Mount the Models tab: `snapshot` is the service's `/config` answer. */
export function mountModelsTab(pane, snapshot, ctx) {
  const types = (snapshot.catalog && snapshot.catalog.types) || [];
  const state = {
    task: initialTask(types, snapshot.pluginConfig.entry.options, snapshot.sessionTask),
    showExcluded: true,
    expanded: new Set(),
    view: null,
    error: ''
  };

  const note = el('div', 'mp-file');
  note.textContent = 'Read-only preview from the saved options + catalog cache. ' +
    'The live Go quota probe can still adjust the auto pick; the bars show ' +
    'the plugin usage snapshot (local /api/experimental/usage/limits, Zen ' +
    'fallback), refreshed each turn — cost stays as text. ctx/out are ' +
    'per-request token caps; Go allowances are shared monthly dollars, ' +
    'not token budgets.';
  pane.append(note);

  const toolsRow = el('div', 'mp-mo-tools');
  const selectWrap = el('div', 'mp-mo-select');
  const eyeWrap = el('div', 'mp-mo-eye');
  toolsRow.append(selectWrap, eyeWrap);
  pane.append(toolsRow);
  const chainWrap = el('div', 'mp-mo-chain');
  pane.append(chainWrap);

  const paintChain = () => {
    clearNode(chainWrap);
    if (state.error) {
      const err = el('div', 'mp-mo-empty');
      err.textContent = state.error;
      chainWrap.append(err);
      ctx.fitHeight();
      return;
    }
    if (!state.view) {
      const loading = el('div', 'mp-mo-empty');
      loading.textContent = 'Loading the chain…';
      chainWrap.append(loading);
      return;
    }
    const view = state.view;
    const head = el('div', 'mp-mo-pickline');
    if (!view.found) {
      head.textContent = 'No models configured for task \u2018' + state.task + '\u2019.';
      chainWrap.append(head);
      ctx.fitHeight();
      return;
    }
    let pickText = view.pick ? ('Pick: ' + view.pick) : 'Pick: none';
    if (view.pickSource === 'fallback') pickText += ' (fallback)';
    if (view.pickNote) pickText += ' — ' + view.pickNote;
    head.textContent = pickText + ' · ' + view.sideNote +
      (view.maxCost !== null ? ' · cap $' + view.maxCost + '/1M' : ' · no cap');
    chainWrap.append(head);
    const hasCaps = view.chain.some((r) => r.context !== null || (r.modalities && r.modalities.length));
    if (view.chain.length && !hasCaps) {
      const stale = el('div', 'mp-mo-empty');
      stale.textContent = 'No capability data in the plugin cache — rows predate ' +
        'context/modalities. Refresh the cache to see them: delete ' +
        '.opencode/.modelselect-cache/model-config-cache.json in the project ' +
        'and reopen this panel (it refetches automatically otherwise).';
      chainWrap.append(stale);
    }
    const rows = view.chain.filter((r) => state.showExcluded || r.status !== 'excluded');
    if (!rows.length) {
      const empty = el('div', 'mp-mo-empty');
      empty.textContent = view.fallback
        ? 'No ranked rows — answering with the fallback model.'
        : (view.chain.length ? 'All rows excluded — toggle the eye to show them.' : 'No ranked rows for this task.');
      chainWrap.append(empty);
    }
    rows.forEach((row) => { chainWrap.append(modelRow(row, ctx, state.expanded)); });
    ctx.fitHeight();
  };

  const load = () => {
    state.error = '';
    state.view = null;
    paintChain();
    ctx.api.chain(state.task).then((view) => {
      state.view = view;
      paintChain();
    }, (err) => {
      state.error = 'Could not read the chain: ' + errText(err);
      paintChain();
    });
  };

  // Eye toggle: a themed icon button, not an emoji label — the kit button
  // takes text only, so this paints the SVG directly.
  const eyeBtn = el('button', 'mp-mo-eyebtn');
  eyeBtn.type = 'button';
  const paintEye = () => {
    clearNode(eyeBtn);
    const show = state.showExcluded;
    eyeBtn.appendChild(svgIcon(show ? 'eye' : 'eye-off', ''));
    try {
      eyeBtn.setAttribute('aria-label', show ? 'Hide excluded models' : 'Show excluded models');
      eyeBtn.setAttribute('title', show ? 'Hide excluded models' : 'Show excluded models');
      eyeBtn.setAttribute('data-icon', show ? 'eye' : 'eye-off');
    } catch (e) { /* labels are best-effort */ }
  };
  eyeBtn.addEventListener('click', () => {
    state.showExcluded = !state.showExcluded;
    paintEye();
    paintChain();
  });
  paintEye();
  eyeWrap.append(eyeBtn);

  const taskCell = mkSelect(selectWrap, {
    label: 'task',
    value: state.task,
    options: typeOptions(types),
    searchable: true,
    searchPlaceholder: 'Filter task types…',
    onEdit: () => {
      state.task = taskCell.value;
      load();
    }
  });

  load();
}
