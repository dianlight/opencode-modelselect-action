'use strict';

/**
 * Unit tests for the quota usage builder (`service/src/quota.js`).
 *
 * The host refuses the whole provider answer unless it passes
 * `quotaProviderSchemasV1.usage`, so every case is validated with the real
 * SDK schema: a window shape the host does not know fails here instead of
 * blanking the Usage card at runtime. No filesystem, no process.
 */

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let buildQuotaUsage;
let quotaProviderSchemasV1;

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

before(async () => {
  const quota = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'quota.js')).href);
  buildQuotaUsage = quota.buildQuotaUsage;
  ({ quotaProviderSchemasV1 } = await import('@openchamber/sdk/schemas'));
});

function validate(data) {
  const parsed = quotaProviderSchemasV1.usage.safeParse(data);
  assert.ok(parsed.success, JSON.stringify(parsed.error && parsed.error.issues));
}

function v2(models, tasks) {
  const table = {};
  for (const [task, ids] of Object.entries(tasks || { generic: ['alpha'] })) {
    table[task] = { models: ids, model: ids[0] };
  }
  return { configV2: { 'task-types-v2': table }, registry: { models } };
}

function alpha(extra) {
  return Object.assign({
    alpha: {
      id: 'alpha',
      variants: [
        { provider: 'opencode', model: 'alpha-free', free: true, cost: 0 },
        { provider: 'opencode-go', model: 'alpha', free: false, cost: 1 },
      ],
    },
  }, extra || {});
}

function build(overrides) {
  return buildQuotaUsage(Object.assign({ now: NOW, hasGoKey: true }, overrides || {}));
}

function titleOf(data, key) {
  return Object.keys(data.usage.models[key].windows)[0];
}

describe('quota usage', () => {
  it('groups a model served by several providers into one short line', () => {
    const data = build(Object.assign(v2(alpha()), {
      usage: { go: { monthly: { percent: 40, limited: false, resetsAt: NOW + 3600 * 1000 } } },
    }));
    validate(data);
    assert.deepEqual(Object.keys(data.usage.models), ['alpha']);
    assert.equal(titleOf(data, 'alpha'), 'alpha[GO,ZEN] monthly');
    const window = data.usage.models.alpha.windows[titleOf(data, 'alpha')];
    assert.equal(window.usedPercent, 40);
    assert.equal(window.resetAt, NOW + 3600 * 1000);
    // Provider-level Go windows stay at the top.
    assert.deepEqual(Object.keys(data.usage.windows), ['Go monthly']);
    assert.equal(data.configured, true);
  });

  it('dedupes a model named by several tasks into one group', () => {
    const data = build(v2(alpha(), { generic: ['alpha'], review: ['alpha'] }));
    validate(data);
    assert.deepEqual(Object.keys(data.usage.models), ['alpha']);
  });

  it('turns a fresh latch into a retry line', () => {
    const data = build(Object.assign(v2(alpha()), {
      latch: {
        version: 2,
        models: { 'opencode/alpha-free': { at: NOW - 1000, until: NOW + 90 * 60 * 1000, kind: 'rate-limit', detail: '429' } },
      },
    }));
    validate(data);
    const title = titleOf(data, 'alpha');
    assert.equal(title, 'alpha[GO,ZEN] retry 1h 30m');
    const window = data.usage.models.alpha.windows[title];
    assert.equal(window.usedPercent, 100);
    assert.equal(window.resetAt, NOW + 90 * 60 * 1000);
  });

  it('applies the legacy global latch to the model', () => {
    const data = build(Object.assign(v2(alpha()), {
      latch: { at: NOW - 1000, until: NOW + 60 * 1000, kind: 'exhaustion' },
    }));
    validate(data);
    assert.match(titleOf(data, 'alpha'), /retry 1m/);
  });

  it('prefers the soonest retry when several variants are latched', () => {
    const data = build(Object.assign(v2(alpha()), {
      latch: {
        version: 2,
        models: {
          'opencode-go/alpha': { at: NOW - 1000, until: NOW + 3 * 3600 * 1000, kind: 'paid-limit' },
          'opencode/alpha-free': { at: NOW - 1000, until: NOW + 30 * 60 * 1000, kind: 'rate-limit' },
        },
      },
    }));
    validate(data);
    assert.match(titleOf(data, 'alpha'), /retry 30m/);
  });

  it('summarizes a Console budget and keeps the spend value', () => {
    const data = build(Object.assign(v2(alpha()), {
      usage: {
        go: { monthly: { percent: 40, limited: false, resetsAt: NOW + 3600 * 1000 } },
        budgets: [{
          id: 'team',
          percent: 50,
          models: [{ providerID: 'opencode-go', modelID: 'alpha', spent: 5, limit: 10, percent: 50, resetsAt: NOW + 7200 * 1000 }],
        }],
      },
    }));
    validate(data);
    const title = titleOf(data, 'alpha');
    assert.equal(title, 'alpha[GO,ZEN] budget');
    const window = data.usage.models.alpha.windows[title];
    assert.equal(window.usedPercent, 50);
    assert.deepEqual(window.value, { kind: 'spend', spent: 5, limit: 10 });
    assert.equal(window.resetAt, NOW + 7200 * 1000);
  });

  it('reports a model no active provider serves as unavailable', () => {
    const data = build(Object.assign(v2(alpha()), { activeKeys: new Set() }));
    validate(data);
    const title = titleOf(data, 'alpha');
    assert.equal(title, 'alpha[GO,ZEN] unavailable');
    assert.equal(data.usage.models.alpha.windows[title].usedPercent, null);
  });

  it('prefers live Go meters over the cached snapshot', () => {
    const data = build(Object.assign(v2(alpha()), {
      usage: { go: { monthly: { percent: 40, limited: false, resetsAt: NOW + 1000 } } },
      liveGo: { monthly: { percent: 91, limited: true, resetsAt: NOW + 2000 } },
    }));
    validate(data);
    const title = titleOf(data, 'alpha');
    assert.match(title, /monthly/);
    assert.equal(data.usage.models.alpha.windows[title].usedPercent, 91);
  });

  it('merges a partial live reading with the cached windows', () => {
    const data = build(Object.assign(v2(alpha()), {
      usage: { go: { weekly: { percent: 10, limited: false, resetsAt: NOW + 1000 } } },
      liveGo: { monthly: { percent: 20, limited: false, resetsAt: NOW + 2000 } },
    }));
    validate(data);
    assert.deepEqual(Object.keys(data.usage.windows), ['Go weekly', 'Go monthly']);
  });

  it('falls back to the pick status when no snapshot exists', () => {
    const data = build(Object.assign(v2(alpha()), {
      status: { model: 'opencode-go/alpha', goPercent: 33, goLimited: false },
    }));
    validate(data);
    assert.equal(data.usage.windows['Go monthly'].usedPercent, 33);
    assert.equal(data.usage.models.alpha.windows[titleOf(data, 'alpha')].usedPercent, 33);
  });

  it('falls back to the v1 catalog when no v2 table exists', () => {
    const data = build({
      catalogConfig: {
        'task-types': {
          generic: {
            go_ranked: [{ model: 'opencode-go/alpha', blended_cost: 1 }],
            free_ranked: [{ model: 'opencode/alpha-free', blended_cost: 0 }],
          },
        },
      },
    });
    validate(data);
    assert.deepEqual(Object.keys(data.usage.models), ['alpha']);
    assert.equal(titleOf(data, 'alpha'), 'alpha[GO,ZEN] no data');
  });

  it('reports no data honestly and stays unconfigured without a key', () => {
    const data = build(Object.assign(v2(alpha()), { hasGoKey: false }));
    validate(data);
    assert.equal(data.configured, false);
    assert.equal(typeof data.error, 'string');
    assert.deepEqual(Object.keys(data.usage.windows), []);
    assert.equal(titleOf(data, 'alpha'), 'alpha[GO,ZEN] no data');
  });

  it('titles with the model slug, never the registry display name', () => {
    const models = alpha();
    models.alpha.name = 'Alpha Pretty Name';
    const data = build(Object.assign(v2(models), {
      usage: { go: { monthly: { percent: 40, limited: false, resetsAt: NOW + 1000 } } },
    }));
    validate(data);
    assert.equal(titleOf(data, 'alpha'), 'alpha[GO,ZEN] monthly');
    assert.doesNotMatch(titleOf(data, 'alpha'), /Alpha Pretty Name/);
  });

  it('uses a short tag for an unknown provider', () => {
    const models = {
      alpha: {
        id: 'alpha',
        variants: [
          { provider: 'opencode-go', model: 'alpha', cost: 1 },
          { provider: 'opencode', model: 'alpha-free', cost: 0 },
          { provider: 'weird-provider', model: 'alpha-x', cost: 2 },
        ],
      },
    };
    const data = build(v2(models));
    validate(data);
    assert.match(titleOf(data, 'alpha'), /^alpha\[GO,ZEN,WEI\]/);
  });

  it('keeps at most the host cap of 64 model entries', () => {
    const models = {};
    const tasks = [];
    for (let i = 0; i < 70; i += 1) {
      const id = 'm' + i;
      tasks.push(id);
      models[id] = { id, variants: [{ provider: 'opencode', model: id + '-free', free: true, cost: 0 }] };
    }
    const data = build(v2(models, { generic: tasks }));
    validate(data);
    assert.equal(Object.keys(data.usage.models).length, 64);
  });
});
