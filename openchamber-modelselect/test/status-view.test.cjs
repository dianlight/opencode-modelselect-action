'use strict';

/**
 * Unit tests for the host-rendered status view builder
 * (`service/src/view.js`).
 *
 * The host refuses the whole answer unless it passes
 * `guestStatusViewSchema`, so every case here is validated with the real
 * SDK schema — a row that drifts out of the 16-row cap, reuses an id, or
 * carries an empty/oversized string fails the test instead of silently
 * blanking the section at runtime.
 */

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let buildView;
let formatAge;
let formatCountdown;
let pickSummary;
let guestStatusViewSchema;
let GUEST_STATUS_VIEW_ICON;
let GUEST_STATUS_VIEW_ROWS_MAX;

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);

before(async () => {
  const view = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'view.js')).href);
  buildView = view.buildView;
  formatAge = view.formatAge;
  formatCountdown = view.formatCountdown;
  pickSummary = view.pickSummary;
  ({ guestStatusViewSchema } = await import('@openchamber/sdk/schemas'));
  ({ GUEST_STATUS_VIEW_ICON, GUEST_STATUS_VIEW_ROWS_MAX } = await import('@openchamber/sdk'));
});

function validate(view) {
  const parsed = guestStatusViewSchema.safeParse(view);
  if (!parsed.success) {
    assert.fail('view does not match the host schema: ' + JSON.stringify(parsed.error.issues, null, 2) +
      '\n' + JSON.stringify(view, null, 2));
  }
  return view;
}

function rowsById(view) {
  const map = {};
  for (const row of view.rows) map[row.id] = row;
  return map;
}

function sessionControl(view) {
  const found = (view.controls || []).filter((c) => c.id === 'session-enabled');
  assert.equal(found.length, 1, 'exactly one session-enabled header control');
  return found[0];
}

function status(extra) {
  return Object.assign({
    sessionID: 'ses_test',
    taskType: 'bugfix',
    tier: 'free',
    model: 'opencode/zen-free',
    decision: 'pinned@0.8',
    goOk: false,
    think: 'high',
    variant: null,
    freeExhausted: false,
    source: 'auto',
    suggestOnly: false,
    updatedAt: NOW - 5 * 60 * 1000
  }, extra || {});
}

function snapshot(extra) {
  return Object.assign({
    now: NOW,
    directory: '/projects/demo',
    found: true,
    status: status(),
    sessionID: 'ses_test',
    knownTypes: ['bugfix', 'review'],
    sync: true,
    freeQuota: null,
    usage: null,
    globalEntry: { checked: true, entry: true }
  }, extra || {});
}

describe('status view', () => {
  it('asks for a project when none is open', () => {
    const view = validate(buildView(snapshot({ directory: null, found: false, status: null })));
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0].id, 'no-project');
    assert.equal(view.rows[0].tone, 'muted');
  });

  it('shows the fix when the plugin is missing', () => {
    const view = validate(buildView(snapshot({ found: false, status: null, globalEntry: { checked: true, entry: false } })));
    const row = rowsById(view)['plugin-missing'];
    assert.equal(row.kind, 'note');
    assert.equal(row.tone, 'error');
    assert.match(row.text, /opencode\.json/);
    assert.equal(sessionControl(view).kind, 'select');
  });

  it('says no pick yet when the plugin is installed but never routed', () => {
    const view = validate(buildView(snapshot({ found: false, status: null })));
    assert.equal(rowsById(view)['no-pick'].tone, 'muted');
    assert.equal(rowsById(view)['plugin-missing'], undefined);
  });

  it('maps the pick onto lines with stable ids', () => {
    const view = validate(buildView(snapshot()));
    const rows = rowsById(view);
    assert.deepEqual(Object.keys(rows), ['task', 'tier', 'model', 'think', 'decision', 'source', 'updated', 'session-state', 'wait']);
    assert.equal(rows.task.value, 'bugfix');
    assert.equal(rows.tier.value, 'free');
    assert.equal(rows.tier.dot, undefined, 'the Go tier state lives in the tooltip, not a dot');
    assert.match(rows.tier.tooltip, /exhausted/);
    assert.equal(rows.model.value, 'opencode/zen-free');
    assert.equal(rows.think.value, 'High');
    assert.equal(rows.decision.value, 'pinned@0.8');
    assert.equal(rows.source.value, 'auto');
    assert.equal(rows.updated.value, '5m ago');
    assert.equal(rows.updated.badge, undefined);
    assert.equal(rows['session-state'].value, 'On for this session');
  });

  it('gives every fixed row a schema-valid Remixicon name', () => {
    const view = validate(buildView(snapshot()));
    const rows = rowsById(view);
    const fixed = ['task', 'tier', 'model', 'think', 'decision', 'source', 'updated', 'wait'];
    for (const id of fixed) {
      assert.equal(typeof rows[id].icon, 'string', id + ' has an icon');
      assert.match(rows[id].icon, GUEST_STATUS_VIEW_ICON, id + ' icon matches the SDK icon pattern');
    }
    assert.equal(new Set(fixed.map((id) => rows[id].icon)).size, fixed.length, 'each row has its own icon');
  });

  it('prefers the manual think variant and flags stale/unlisted picks', () => {
    const view = validate(buildView(snapshot({
      status: status({ variant: 'low', updatedAt: NOW - 30 * 60 * 1000 }),
      knownTypes: ['review']
    })));
    const rows = rowsById(view);
    assert.equal(rows.think.value, 'Low (manual, task High)');
    assert.equal(rows.updated.badge.label, 'last known');
    assert.equal(rows.updated.badge.tone, 'warning');
    assert.equal(rows.task.badge.label, 'unlisted task');
  });

  for (const taskType of ['tts', 'speech', 'embedding', 'music', 'decision', 'router', 'tool-call', 'image', 'video', 'transcription']) {
    it('does not flag the new specialized task type ' + taskType + ' as unlisted', () => {
      const view = validate(buildView(snapshot({ status: status({ taskType: taskType }), knownTypes: [] })));
      assert.equal(rowsById(view).task.badge, undefined);
    });
  }

  it('marks a suggest-only pick without inventing an Auto badge', () => {
    const rows = rowsById(validate(buildView(snapshot({ status: status({ suggestOnly: true, goOk: null }) }))));
    assert.equal(rows.model.badge.label, 'suggest only');
    assert.equal(rows.tier.dot, undefined);
    assert.equal(rows.task.badge, undefined);
  });

  it('no longer draws a Go monthly row: the Console budgets carry the quota', () => {
    const view = validate(buildView(snapshot({
      usage: { go: { monthly: { percent: 82.4, limited: false, resetsAt: NOW + 3600 * 1000 } } }
    })));
    assert.equal(rowsById(view).usage, undefined);
  });

  it('draws one row per model under each Console budget with spent/limit bar', () => {
    const view = validate(buildView(snapshot({
      usage: {
        go: { monthly: { percent: 42, limited: false, resetsAt: NOW + 3600 * 1000 } },
        budgets: [
          {
            id: 'prod-monthly',
            percent: 55,
            limited: false,
            resetsAt: NOW + 7200 * 1000,
            models: [
              { name: 'gpt-5', providerID: 'openai', modelID: 'gpt-5', spent: 12.34, limit: 50, percent: 24.68, resetsAt: NOW + 7200 * 1000 },
              { name: 'claude-4-opus', providerID: 'anthropic', modelID: 'claude-4-opus', spent: 8.90, limit: 100, percent: 8.9, resetsAt: NOW + 7200 * 1000 }
            ]
          },
          {
            id: 'research',
            percent: null,
            limited: false,
            resetsAt: null,
            models: [
              { name: 'deep-research', providerID: 'openai', modelID: 'deep-research', spent: null, limit: null, percent: null, resetsAt: null }
            ]
          }
        ]
      }
    })));
    const rows = rowsById(view);
    const gpt = rows['budget-0'];
    assert.ok(gpt, 'gpt-5 budget row present');
    assert.equal(gpt.label, 'prod-monthly — gpt-5');
    assert.equal(gpt.value, '$12.34 / $50.00');
    assert.equal(gpt.content.kind, 'bar');
    assert.equal(gpt.content.value, 25);
    assert.equal(gpt.content.tone, 'success');
    const deep = rows['budget-2'];
    assert.ok(deep, 'no-cap budget row present');
    assert.equal(deep.value, '— / no cap');
    assert.equal(deep.content, undefined, 'no percent -> no bar');
    assert.equal(deep.valueTone, 'muted');
    assert.match(gpt.tooltip, /resets in 2h 0m/);
  });

  it('caps many budget windows at the SDK maximum while the header control survives', () => {
    const budgets = [];
    for (let w = 0; w < 8; w++) {
      const models = [];
      for (let m = 0; m < 8; m++) {
        models.push({ name: 'model-' + w + '-' + m, spent: m, limit: 100, percent: m * 3, resetsAt: NOW + 3600 * 1000 });
      }
      budgets.push({ id: 'window-' + w, models });
    }
    const view = validate(buildView(snapshot({
      usage: { go: { monthly: { percent: 10, limited: false } }, budgets },
      freeQuota: null
    })));
    assert.ok(view.rows.length <= GUEST_STATUS_VIEW_ROWS_MAX, 'rows stay within the SDK cap');
    assert.equal(view.rows.length, GUEST_STATUS_VIEW_ROWS_MAX, 'the freed row is spent on budget data');
    assert.equal(sessionControl(view).value, 'on', 'header control survives the cap');
    assert.equal(view.rows.some((r) => r.id === 'router'), false, 'no router row spends the budget');
    assert.equal(new Set(view.rows.map((r) => r.id)).size, view.rows.length, 'row ids stay unique');
  });

  it('keeps budget row ids schema-valid and unique for long or colliding names', () => {
    // Before the fix these ids came from `idOf(budget.id) + '-' + idOf(name)`:
    // up to 84 chars (over the host's 40-char cap) and duplicated whenever an
    // empty budget id or a truncated model name repeated — either way
    // guestStatusViewSchema rejects the whole answer and the section blanks.
    const longName = 'model-' + 'x'.repeat(200);
    const longBudget = 'budget-' + 'y'.repeat(200);
    const view = validate(buildView(snapshot({
      usage: {
        budgets: [
          { id: '', models: [
            { name: 'gpt-5', spent: 1, limit: 10, percent: 10, resetsAt: null },
            { name: 'gpt-5', spent: 2, limit: 10, percent: 20, resetsAt: null }
          ] },
          { id: longBudget, models: [
            { name: longName, spent: 3, limit: 10, percent: 30, resetsAt: null }
          ] },
          { id: longBudget, models: [
            { name: longName, spent: 4, limit: 10, percent: 40, resetsAt: null }
          ] }
        ]
      },
      freeQuota: null
    })));
    const budgets = view.rows.filter((r) => r.id.startsWith('budget-'));
    assert.equal(budgets.length, 4, 'one row per model');
    assert.equal(new Set(view.rows.map((r) => r.id)).size, view.rows.length, 'row ids stay unique');
    for (const row of budgets) {
      assert.match(row.id, /^[a-z][a-z0-9-]{0,39}$/, row.id + ' matches the host id pattern');
    }
    // The human text is not lost: it lives in label/tooltip instead of the id.
    assert.equal(budgets[0].label, 'gpt-5');
    assert.equal(budgets[2].label.length <= 60, true, 'long label is clamped, not dropped');
    assert.match(budgets[2].tooltip, /^budget-yyy/);
    assert.match(budgets[2].value, /^\$3\.00 \/ \$10\.00$/);
  });

  it('folds fresh free-tier latches into one Exhausted row and drops expired ones', () => {
    const view = validate(buildView(snapshot({
      freeQuota: {
        version: 2,
        models: {
          'opencode/zen-free': { at: NOW - 60000, until: NOW + 2 * 3600 * 1000 + 15 * 60000, kind: 'exhaustion', detail: 'quota spent' },
          'opencode/rate-limited': { at: NOW - 60000, until: NOW + 5 * 60 * 1000 + 30000, kind: 'rate-limit' },
          'opencode/gone': { at: NOW - 7200000, until: NOW - 60000, kind: 'exhaustion' }
        }
      }
    })));
    const row = rowsById(view).exhausted;
    assert.equal(row.value, '2', 'two fresh latches, the expired one is dropped');
    assert.equal(row.dot, 'warning');
    assert.equal(row.icon, 'arrow-down-s-line', 'closed accordion shows a down chevron');
    assert.equal(row.actions[0].id, 'exhausted-toggle');
    assert.equal(row.actions[0].label, '▾', 'the toggle is an icon-only button');
    assert.match(row.tooltip, /next retry in 5m 30s/);
    assert.match(row.tooltip, /▾ Show details/, 'the toggle words live in the popover');

    const open = validate(buildView(snapshot({
      freeQuota: {
        version: 2,
        models: {
          'opencode/zen-free': { at: NOW - 60000, until: NOW + 2 * 3600 * 1000 + 15 * 60000, kind: 'exhaustion', detail: 'quota spent' },
          'opencode/rate-limited': { at: NOW - 60000, until: NOW + 5 * 60 * 1000 + 30000, kind: 'rate-limit' }
        }
      },
      ui: { exhaustedOpen: true }
    })));
    const openRow = rowsById(open).exhausted;
    assert.equal(openRow.icon, 'arrow-up-s-line', 'open accordion shows an up chevron');
    assert.equal(openRow.actions[0].label, '▴');
    assert.match(openRow.tooltip, /▴ Hide details/);
    const notes = open.rows.filter((r) => r.kind === 'note');
    assert.equal(notes.length, 2);
    assert.match(notes[0].text, /Free tier exhausted — opencode\/zen-free — retry in 2h 15m · quota spent/);
    assert.match(notes[1].text, /Rate limited — opencode\/rate-limited — retry in 5m 30s/);
    assert.equal(notes[0].tone, 'warning');
    assert.equal(notes[0].id, 'exhausted-0');
  });

  it('turns the Tier row into a select only when the entry exists', () => {
    const withEntry = rowsById(validate(buildView(snapshot({ tierOption: 'go' })))).tier;
    assert.equal(withEntry.actions.length, 1);
    assert.equal(withEntry.actions[0].kind, 'select');
    assert.equal(withEntry.actions[0].id, 'tier');
    assert.equal(withEntry.actions[0].value, 'go');
    assert.deepEqual(withEntry.actions[0].options.map((o) => o.value), ['auto', 'go', 'free']);

    const without = rowsById(validate(buildView(snapshot()))).tier;
    assert.equal(without.actions, undefined, 'no entry -> nothing to write');
  });

  it('summarises a pick for the session action toast', () => {
    const summary = pickSummary(status({ suggestOnly: true }), NOW);
    assert.equal(summary.text, 'bugfix · free · opencode/zen-free · High · suggest only · 5m ago');
    assert.equal(summary.taskType, 'bugfix');
    assert.equal(summary.model, 'opencode/zen-free');
    assert.equal(summary.stale, false);
    assert.equal(pickSummary(null, NOW), null);

    const stale = pickSummary(status({ updatedAt: NOW - 30 * 60000 }), NOW);
    assert.equal(stale.stale, true);
    assert.match(stale.text, /last known$/);
  });

  it('shows event-derived delivery state only after the first turn event', () => {
    const without = rowsById(validate(buildView(snapshot())));
    assert.equal(without.delivery, undefined, 'no guessed delivery row from the status file age');
    assert.equal(pickSummary(status(), NOW).delivery, '');

    const delivery = { activity: 'idle', at: NOW - 60000, reply: 'Done: the wait fired.', error: '' };
    const withEvent = rowsById(validate(buildView(snapshot({ delivery: delivery }))));
    assert.equal(withEvent.delivery.value, 'idle');
    assert.match(withEvent.delivery.tooltip, /Done: the wait fired/);
    const summary = pickSummary(status(), NOW, delivery);
    assert.equal(summary.text,
      'bugfix · free · opencode/zen-free · High · 5m ago · idle — Done: the wait fired.');
    assert.equal(summary.delivery, 'idle — Done: the wait fired.');
  });

  it('shows a failed turn without a reply preview', () => {
    const delivery = { activity: 'failed', at: NOW - 1000, reply: '', error: 'provider refused the turn' };
    const rows = rowsById(validate(buildView(snapshot({ delivery: delivery }))));
    assert.equal(rows.delivery.value, 'failed');
    assert.equal(rows.delivery.dot, 'error');
    assert.equal(rows.delivery.icon, 'error-warning-line');
    assert.equal(rows.delivery.valueTone, 'error');
    assert.match(rows.delivery.tooltip, /provider refused the turn/);
    assert.doesNotMatch(rows.delivery.tooltip, /Done:/);
  });

  it('shows a waiting ask and a running turn retrying a failed ref', () => {
    const waiting = rowsById(validate(buildView(snapshot({
      delivery: { activity: 'waiting', at: NOW - 1000, reply: 'bash', error: '' }
    })))).delivery;
    assert.equal(waiting.value, 'waiting');
    assert.equal(waiting.icon, 'time-line');
    assert.equal(waiting.dot, 'warning');
    assert.match(waiting.tooltip, /waiting — bash/);

    const retrying = rowsById(validate(buildView(snapshot({
      delivery: { activity: 'running', at: NOW - 1000, reply: '', error: '' },
      failedRefs: [{ ref: 'opencode-go/gpt-5.6-luna', reason: 'rate-limited', until: NOW + 5 * 60000 }]
    })))).delivery;
    assert.equal(retrying.value, 'retrying');
    assert.equal(retrying.icon, 'refresh-line');
    assert.equal(retrying.dot, 'warning');
    assert.match(retrying.tooltip, /retrying opencode-go\/gpt-5\.6-luna · retry in 5m 0s/);
  });

  it('gives the Updated row an icon-only force-update action', () => {
    const row = rowsById(validate(buildView(snapshot()))).updated;
    assert.equal(row.actions[0].kind, 'button');
    assert.equal(row.actions[0].id, 'status-refresh');
    assert.equal(row.actions[0].label, '⟳', 'the force-update button is an icon glyph');
    assert.match(row.tooltip, /⟳ Force update re-reads the routing inputs/, 'the words live in the popover');
  });

  it('draws the manual wait row: idle offers the arm button, armed counts down to the cap', () => {
    const idle = rowsById(validate(buildView(snapshot()))).wait;
    assert.equal(idle.value, 'idle');
    assert.equal(idle.icon, 'timer-line');
    assert.equal(idle.actions[0].kind, 'button');
    assert.equal(idle.actions[0].id, 'wait-arm');
    assert.equal(idle.actions[0].label, '⏱', 'the arm button is an icon glyph');
    assert.match(idle.tooltip, /Arm a wait \(default 12h/);
    assert.doesNotMatch(idle.tooltip, /Waiting for/);

    const armed = rowsById(validate(buildView(snapshot({
      wait: {
        sessionID: 'ses_test', armed: true, ref: 'opencode/zen-free', phase: 'armed',
        eligible: true, startedAt: NOW - 60000, deadline: NOW + 2 * 3600000, updatedAt: NOW
      }
    })))).wait;
    assert.equal(armed.value, '2h 0m left');
    assert.equal(armed.dot, 'warning');
    assert.equal(armed.actions[0].id, 'wait-arm');
    assert.equal(armed.actions[0].label, '■');
    assert.match(armed.tooltip, /Waiting for opencode\/zen-free/);
    assert.match(armed.tooltip, /cap in 2h 0m/);
    assert.match(armed.tooltip, /Stop the wait/);

    const restarting = rowsById(validate(buildView(snapshot({
      wait: {
        sessionID: 'ses_test', armed: true, ref: null, phase: 'restarting',
        eligible: true, startedAt: NOW - 60000, deadline: NOW + 3600000, updatedAt: NOW
      }
    })))).wait;
    assert.equal(restarting.value, 'restarting');
    assert.equal(restarting.dot, 'info');
    assert.match(restarting.tooltip, /any model in the session chain/);
    assert.match(restarting.tooltip, /restart queued/);
  });

  it('moves the router out of the rows into a unique header control', () => {
    const view = validate(buildView(snapshot({ tierOption: 'go' })));
    assert.equal(rowsById(view).router, undefined, 'no router row spends the cap');
    const control = sessionControl(view);
    assert.equal(control.kind, 'select');
    assert.deepEqual(control.options.map((o) => o.value), ['on', 'off']);
    assert.equal(view.controls.length, 1);
    const ids = view.controls.map((c) => c.id);
    for (const row of view.rows) {
      if (row.kind !== 'line') continue;
      for (const action of row.actions || []) ids.push(action.id);
      if (row.content && row.content.kind === 'segmented') ids.push(row.content.id);
    }
    assert.equal(new Set(ids).size, ids.length, 'header and row control ids are unique');
  });

  it('keeps the header control even with many latches, and never exceeds 16 rows', () => {
    const models = {};
    for (let i = 0; i < 20; i++) {
      models['opencode/model-' + i] = { at: NOW - 60000, until: NOW + 3600000, kind: 'exhaustion' };
    }
    const collapsed = validate(buildView(snapshot({ freeQuota: { version: 2, models } })));
    assert.equal(rowsById(collapsed).exhausted.value, '20');
    assert.ok(collapsed.rows.length < GUEST_STATUS_VIEW_ROWS_MAX, 'one row, not twenty notes');

    const open = validate(buildView(snapshot({ freeQuota: { version: 2, models }, ui: { exhaustedOpen: true } })));
    assert.equal(open.rows.length, GUEST_STATUS_VIEW_ROWS_MAX);
    assert.equal(sessionControl(open).value, 'on');
  });

  it('exposes session modelselect as a header select with on/off values', () => {
    const on = sessionControl(validate(buildView(snapshot({ sessionDisabled: false }))));
    assert.equal(on.kind, 'select');
    assert.deepEqual(on.options.map((o) => o.value), ['on', 'off']);
    assert.equal(on.value, 'on');
    const off = sessionControl(validate(buildView(snapshot({ sessionDisabled: true }))));
    assert.equal(off.value, 'off');
    const rows = rowsById(validate(buildView(snapshot({ sessionDisabled: true }))));
    assert.equal(rows['session-state'].value, 'Off for this session');
    assert.equal(rows['session-state'].valueTone, 'warning');
  });

  it('adds per-request caps and Go dollar allowance to the Model tooltip', () => {
    const view = validate(buildView(snapshot({
      pickedCaps: { output: 256000, monthlyUsage: { go: 60, 'go-plus': 240 } }
    })));
    const tooltip = rowsById(view).model.tooltip;
    assert.match(tooltip, /output cap 256k tokens\/request/);
    assert.match(tooltip, /Go allowance \$60\/mo/);
    assert.match(tooltip, /shared dollars, not a token budget/);
  });

  it('reports the effective limit and its source in the Model tooltip, keeping the alias row', () => {
    const view = validate(buildView(snapshot({
      status: status({
        model: 'opencode/muse-spark-1.3-contributor-free',
        limits: { context: 200000, output: 64000, source: 'catalog' }
      })
    })));
    const row = rowsById(view).model;
    // The pick row still names the alias the chain resolved.
    assert.equal(row.value, 'opencode/muse-spark-1.3-contributor-free');
    assert.match(row.tooltip, /effective limit context 200k tokens, completion 64k tokens \(catalog\)/);
    // No extra row: the note lives in the existing Model tooltip.
    assert.equal(rowsById(view)['effective-limit'], undefined);
  });

  it('omits the effective-limit note when the status carries none', () => {
    const view = validate(buildView(snapshot()));
    assert.doesNotMatch(rowsById(view).model.tooltip, /effective limit/);
  });

  it('clamps long model refs so the host schema still accepts them', () => {
    const long = 'opencode/' + 'x'.repeat(200);
    const view = validate(buildView(snapshot({ status: status({ model: long, decision: 'y'.repeat(200) }) })));
    const rows = rowsById(view);
    assert.ok(rows.model.value.length <= 80);
    assert.ok(rows.model.tooltip.length <= 200);
    assert.ok(rows.decision.value.length <= 80);
  });

  it('keeps the model list closed around the used model and opens it from its toggle', () => {
    const chain = [
      { model: 'a/one', status: 'standby', reason: 'failover #1 of 3', side: 'free', score: 90, cost: 0, context: 200000, bar: { label: 'free · no quota cap' } },
      { model: 'a/two', status: 'excluded', reason: 'quota latched' },
      { model: 'a/used', status: 'pick' }
    ];
    const base = {
      status: status({ anchor: 'modelselect/auto-free-first', model: 'a/used' }),
      chainView: { found: true, chain }
    };
    const closed = rowsById(validate(buildView(snapshot(base))));
    assert.equal(closed['chain-0'].label, '#3 a/used', 'the used model titles the list with its chain position');
    assert.equal(closed['chain-0'].icon, 'arrow-down-s-line', 'a closed list shows a down chevron');
    assert.equal(closed['chain-1'], undefined, 'the other models stay folded away');
    assert.equal(closed['chain-0'].actions[0].id, 'models-toggle');
    assert.equal(closed['chain-0'].actions[0].label, '▾', 'the list toggle is an icon-only button');
    assert.match(closed['chain-0'].tooltip, /▾ Show all 3 chain models/, 'the words live in the popover');

    const open = rowsById(validate(buildView(snapshot(Object.assign({ ui: { modelsOpen: true } }, base)))));
    assert.equal(open['chain-0'].icon, 'arrow-up-s-line', 'an open list shows an up chevron');
    assert.equal(open['chain-0'].actions[0].label, '▴');
    assert.match(open['chain-0'].tooltip, /▴ Hide list/);
    assert.equal(open['chain-2'].label, '#1 a/one');
    assert.match(open['chain-2'].tooltip,
      /#1 · failover #1 of 3 · free tier · score 90 · \$0\/1M · 200k ctx · free · no quota cap/);
  });

  it('draws the auto chain in reverse from the used model, folding old rows into its tooltip', () => {
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-free-first', model: 'opencode-go/gemini-4-argon' }),
      ui: { modelsOpen: true },
      chainView: {
        found: true,
        chain: [
          { model: 'opencode-go/gpt-5.6-luna', status: 'excluded', reason: 'quota latched · retry in 1h 0m', score: 93, cost: 0.5, context: 1050000 },
          { model: 'opencode-go/gemini-4-argon', status: 'pick', score: 95.1, cost: 8, context: 1048576 },
          { model: 'opencode/deepseek-v4.1-flash-free', status: 'standby', reason: 'failover #2', score: 90, cost: 0 }
        ]
      }
    })));
    const rows = rowsById(view);
    assert.deepEqual(Object.keys(rows), ['task', 'tier', 'chain-0', 'chain-1', 'updated', 'session-state', 'wait']);
    assert.equal(rows['chain-0'].label, '#2 opencode-go/gemini-4-argon');
    assert.equal(rows['chain-0'].value, 'used');
    assert.equal(rows['chain-0'].dot, undefined, 'no decorative dot on chain rows');
    assert.equal(rows['chain-0'].badge.label, 'auto-free-first');
    assert.match(rows['chain-0'].tooltip, /^opencode-go\/gemini-4-argon · #2\/3 · Decision pinned@0.8/);
    assert.doesNotMatch(rows['chain-0'].tooltip, /Think|Source|<del>|auto-free-first/);
    assert.equal(rows['chain-1'].label, '#1 opencode-go/gpt-5.6-luna');
    assert.equal(rows['chain-1'].value, 'blocked');
    assert.equal(rows['chain-1'].badge, undefined, 'a non-used chain row does not repeat its reason');
    assert.match(rows['chain-1'].tooltip, /#1 · quota latched · retry in 1h 0m/);
    assert.equal(rows['chain-2'], undefined, 'candidates after the used one are not shown');
  });

  it('colours a ref the session failed on as failed, with its retry reason', () => {
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-go-first', model: 'opencode-go/gemini-4-argon' }),
      ui: { modelsOpen: true },
      failedRefs: [{ ref: 'opencode-go/gpt-5.6-luna', reason: 'rate-limited', until: NOW + 5 * 60000 }],
      chainView: {
        found: true,
        chain: [
          { model: 'opencode-go/gpt-5.6-luna', status: 'standby', reason: 'failover #1' },
          { model: 'opencode-go/gemini-4-argon', status: 'pick' }
        ]
      }
    })));
    const row = rowsById(view)['chain-1'];
    assert.equal(row.value, 'failed');
    assert.equal(row.dot, undefined);
    assert.equal(row.badge, undefined);
    assert.match(row.tooltip, /rate-limited · retry in 5m 0s/);
  });

  it('puts the detailed, redacted error log in a failed row tooltip', () => {
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-go-first', model: 'opencode-go/used' }),
      ui: { modelsOpen: true },
      chainView: {
        found: true,
        chain: [
          {
            model: 'opencode-go/refused', status: 'excluded', reason: 'rate-limited',
            logText: [
              'model: opencode-go/refused',
              'cause: rate-limit · gate: Go quota',
              'status: HTTP 429',
              'events: 2',
              '',
              '[1] rate-limit · HTTP 429',
              'message: quota exhausted for api key [redacted]',
              'body: {"error":"rate_limit_exceeded"}'
            ].join('\n'),
            exclusion: { status: 429, count: 2, events: [] },
            latch: { kind: 'rate-limit', detail: 'retry in 30s' }
          },
          { model: 'opencode-go/used', status: 'pick' }
        ]
      }
    })));
    const row = rowsById(view)['chain-1'];
    assert.equal(row.value, 'blocked');
    assert.match(row.tooltip, /log: HTTP 429/);
    assert.match(row.tooltip, /rate-limit · gate: Go quota/);
    assert.match(row.tooltip, /quota exhausted for api key \[redacted\]/);
    assert.doesNotMatch(row.tooltip, /\n/, 'the log is flattened to one tooltip line');
    assert.ok(row.tooltip.length <= 200, 'the tooltip stays within the host text cap');
  });

  it('caps the chain and says how many earlier candidates are hidden', () => {
    const chain = [];
    for (let i = 0; i < 13; i += 1) {
      chain.push({ model: 'p/m-' + i, status: i === 12 ? 'pick' : 'standby', reason: 'failover #' + i });
    }
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-free-first', model: 'p/m-12' }),
      ui: { modelsOpen: true },
      chainView: { found: true, chain }
    })));
    const shown = view.rows.filter((row) => row.id.startsWith('chain-') && row.id !== 'chain-more');
    assert.equal(shown.length, 8, 'used row plus seven earlier ones');
    assert.equal(shown[0].label, '#13 p/m-12');
    assert.equal(shown[7].label, '#6 p/m-5');
    assert.match(rowsById(view)['chain-more'].text, /\+5 earlier candidates/);
  });

  it('keeps one used row when the pick is not in the preview chain', () => {
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-free-first', model: 'opencode/fallback-x' }),
      chainView: { found: true, chain: [{ model: 'opencode-go/gpt-5.6-luna', status: 'pick' }] }
    })));
    const rows = rowsById(view);
    assert.equal(rows.model.label, 'opencode/fallback-x');
    assert.equal(rows.model.value, 'auto-free-first');
    assert.equal(rows.model.badge.label, 'auto');
    assert.match(rows.model.tooltip, /^opencode\/fallback-x · Decision pinned@0.8/);
    assert.doesNotMatch(rows.model.tooltip, /Think|Source|<del>|auto-free-first/);
    assert.equal(rows['chain-0'], undefined);
  });

  it('leaves auto-small on the normal rows', () => {
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-small' }),
      chainView: { found: true, chain: [{ model: 'opencode/zen-free', status: 'pick' }] }
    })));
    const rows = rowsById(view);
    assert.ok(rows.model);
    assert.ok(rows.think);
    assert.equal(rows['chain-0'], undefined);
  });

  it('keeps the used chain row while many budget rows compete for the cap', () => {
    const budgets = [];
    for (let w = 0; w < 8; w += 1) {
      budgets.push({ id: 'w' + w, models: [{ name: 'm' + w, spent: 1, limit: 10, percent: 10 }] });
    }
    const view = validate(buildView(snapshot({
      status: status({ anchor: 'modelselect/auto-free-first', model: 'a/used' }),
      chainView: {
        found: true,
        chain: [
          { model: 'a/one', status: 'excluded', reason: 'quota latched' },
          { model: 'a/used', status: 'pick' }
        ]
      },
      usage: { budgets }
    })));
    assert.ok(view.rows.length <= GUEST_STATUS_VIEW_ROWS_MAX);
    assert.ok(rowsById(view)['chain-0'], 'the used chain row survives the cap');
  });
});

describe('formatting helpers', () => {
  it('formats ages', () => {
    assert.equal(formatAge(NOW, NOW - 1000), 'just now');
    assert.equal(formatAge(NOW, NOW - 4 * 60000), '4m ago');
    assert.equal(formatAge(NOW, NOW - 3 * 3600000), '3h ago');
    assert.equal(formatAge(NOW, NOW - 50 * 3600000), '2d ago');
    assert.equal(formatAge(NOW, undefined), '—');
  });

  it('formats countdowns', () => {
    assert.equal(formatCountdown(42 * 1000), '42s');
    assert.equal(formatCountdown(5 * 60000 + 30000), '5m 30s');
    assert.equal(formatCountdown(2 * 3600000 + 15 * 60000), '2h 15m');
    assert.equal(formatCountdown(-1), '0s');
  });
});
