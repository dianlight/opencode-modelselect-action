'use strict';

/**
 * Unit tests for the models-chain adapter (`service/src/chain.js`).
 *
 * The chain used to be computed in the panel; it now runs in the service and
 * is served as `GET /chain`, so this is the pure test of the resolution
 * preview (pick, failover, budget cap, per-row usage bars). No filesystem, no
 * process: the service test covers the wiring around it.
 */

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let computeModelsView;

const NOW = Date.UTC(2026, 10, 7, 12, 0, 0);

before(async () => {
  const chain = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'chain.js')).href);
  computeModelsView = chain.computeModelsView;
});

function catalogConfig(extra) {
  return Object.assign({
    'task-types': {
      generic: {
        go: 'opencode-go/gpt-5.6-luna',
        free: 'opencode/deepseek-free',
        go_ranked: [
          { model: 'opencode-go/gemini-4-argon', score: 95.1, input_cost: 4, output_cost: 20, blended_cost: 8, context: 1048576, modalities: ['text', 'image'] },
          {
            model: 'opencode-go/gpt-5.6-luna', score: 93, input_cost: 0.2, output_cost: 1.2,
            blended_cost: 0.5, context: 1050000, modalities: ['text', 'image', 'pdf'],
            output: 256000, monthly_usage: { go: 60, 'go-plus': 240, 'go-teams': 65 },
          },
        ],
        free_ranked: [
          { model: 'opencode/deepseek-free', score: 90, input_cost: 0, output_cost: 0, blended_cost: 0, context: 128000, modalities: ['text'] },
        ],
      },
    },
  }, extra || {});
}

function latch(model, until) {
  return { version: 2, models: { [model]: { at: NOW - 60000, until: until, kind: 'exhaustion', detail: 'spent' } } };
}

describe('models chain', () => {
  it('picks the preferred side and marks exactly one row', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first' },
      latchData: null,
      now: NOW,
    });
    assert.equal(view.found, true);
    assert.equal(view.side, 'free');
    assert.equal(view.pick, 'opencode/deepseek-free');
    assert.equal(view.pickSource, 'chain');
    assert.match(view.sideNote, /auto → free-first/);
    assert.equal(view.chain.filter((r) => r.status === 'pick').length, 1);
    assert.equal(view.chain[0].status, 'pick');
    assert.equal(view.chain[0].bar.label, 'PICK · free');
    const goRow = view.chain.find((r) => r.model === 'opencode-go/gpt-5.6-luna');
    assert.equal(goRow.output, 256000);
    assert.deepEqual(goRow.monthlyUsage, { go: 60, 'go-plus': 240, 'go-teams': 65 });
  });

  it('pins the preference from the auto anchor, like the plugin', () => {
    const base = { taskType: 'generic', catalogConfig: catalogConfig(), latchData: null, now: NOW };
    const go = computeModelsView({ ...base, options: { autoPreference: 'free-first' }, anchor: 'modelselect/auto-go-first' });
    assert.equal(go.side, 'go');
    const free = computeModelsView({ ...base, options: { autoPreference: 'go-first' }, anchor: 'modelselect/auto-free-first' });
    assert.equal(free.side, 'free');
    const rosetta = computeModelsView({ ...base, options: { autoPreference: 'go-first' }, anchor: 'modelselect/auto-rosetta' });
    assert.equal(rosetta.side, 'go', 'rosetta follows the configured preference');
  });

  it('fails over to the other side when the free model is latched', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first' },
      latchData: latch('opencode/deepseek-free', NOW + 3 * 3600 * 1000 + 5 * 60000),
      now: NOW,
    });
    assert.equal(view.side, 'go');
    assert.match(view.sideNote, /latched → failover/);
    assert.equal(view.pick, 'opencode-go/gpt-5.6-luna');
    const latched = view.chain.find((r) => r.model === 'opencode/deepseek-free');
    assert.equal(latched.status, 'excluded');
    assert.match(latched.reason, /quota latched · retry in 3h 5m/);
    assert.equal(latched.bar.tone, 'err');
  });

  it('honours a pinned tier and the maxCost cap', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { tier: 'go', maxCost: 2 },
      latchData: null,
      now: NOW,
    });
    assert.equal(view.side, 'go');
    assert.match(view.sideNote, /tier=go/);
    assert.equal(view.maxCost, 2);
    const gemini = view.chain.find((r) => r.model === 'opencode-go/gemini-4-argon');
    assert.equal(gemini.status, 'excluded');
    assert.match(gemini.reason, /over maxCost \$2/);
    assert.equal(gemini.bar.pct, 100);
    assert.equal(gemini.bar.tone, 'err');
  });

  it('reports the Go monthly window on the pick row as a bar', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { tier: 'go' },
      latchData: null,
      usage: { go: { monthly: { percent: 42.4, limited: false, resetsAt: NOW + 3600 * 1000 } } },
      now: NOW,
    });
    const pick = view.chain.find((r) => r.status === 'pick');
    assert.equal(pick.bar.pct, 42);
    assert.equal(pick.bar.tone, 'ok');
    assert.equal(pick.bar.label, 'PICK · Go monthly 42%');
  });

  it('marks a limited Go window red with its reset', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { tier: 'go' },
      latchData: null,
      usage: { go: { monthly: { percent: 100, limited: true, resetsAt: NOW + 90 * 60000 } } },
      now: NOW,
    });
    const pick = view.chain.find((r) => r.status === 'pick');
    assert.equal(pick.bar.tone, 'err');
    assert.match(pick.bar.label, /limited · resets 1h 30m/);
  });

  it('says the task is unknown instead of throwing', () => {
    const view = computeModelsView({
      taskType: 'nope',
      catalogConfig: catalogConfig(),
      options: {},
      latchData: null,
      now: NOW,
    });
    assert.equal(view.found, false);
  });
});

describe('models chain — provider-model v2', () => {
  const REGISTRY = {
    schema_version: 2,
    models: {
      'gpt-5.6-luna': {
        id: 'gpt-5.6-luna',
        score: 93,
        variants: [
          { provider: 'google', model: 'gpt-5.6-luna', free: false, cost: 0.5, media_in: ['text'] },
          {
            provider: 'opencode-go', model: 'gpt-5.6-luna', free: false, cost: 0.5,
            media_in: ['text'], output: 256000,
            monthly_usage: { go: 60, 'go-plus': 240, 'go-teams': 65 },
          },
          { provider: 'opencode', model: 'gpt-5.6-luna-free', free: true, cost: 0, media_in: ['text'] },
        ],
      },
    },
  };
  const V2_CONFIG = catalogConfig({ 'task-types-v2': { generic: { model: 'gpt-5.6-luna', score: 93 } } });

  it('previews the v2 chain and prefers the free variant', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: null,
      registry: REGISTRY,
      now: NOW,
    });
    assert.equal(view.found, true);
    assert.equal(view.registry, true);
    assert.equal(view.side, 'free');
    assert.equal(view.pick, 'opencode/gpt-5.6-luna-free');
    assert.equal(view.pickSource, 'chain');
    assert.equal(view.chain.filter((r) => r.status === 'pick').length, 1);
    assert.match(view.sideNote, /v2 · model=gpt-5\.6-luna/);
  });

  it('applies go-first and the engine tie-break', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'go-first' },
      latchData: null,
      registry: REGISTRY,
      now: NOW,
    });
    assert.equal(view.side, 'go');
    assert.equal(view.pick, 'opencode-go/gpt-5.6-luna');
    const row = view.chain.find((r) => r.model === 'opencode-go/gpt-5.6-luna');
    assert.equal(row.output, 256000);
    assert.deepEqual(row.monthlyUsage, { go: 60, 'go-plus': 240, 'go-teams': 65 });
  });

  it('falls back to the v1 preview without a registry', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: null,
      now: NOW,
    });
    assert.equal(view.registry, undefined);
    assert.equal(view.pick, 'opencode/deepseek-free');
  });

  it('shows unused chain variants as failover standbys, not off-side exclusions', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: null,
      registry: REGISTRY,
      now: NOW,
    });
    const paid = view.chain.find((r) => r.model === 'opencode-go/gpt-5.6-luna');
    assert.equal(paid.status, 'standby');
    assert.match(paid.reason, /failover/);
    assert.equal(paid.bar.tone, 'muted');
    assert.equal(view.chain.some((r) => /off-side/.test(r.reason)), false);
  });

  it('marks Go variants over quota and keeps the free pick', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: null,
      registry: REGISTRY,
      usage: { go: { monthly: { percent: 100, limited: true, resetsAt: NOW + 3600 * 1000 } } },
      now: NOW,
    });
    assert.equal(view.pick, 'opencode/gpt-5.6-luna-free');
    const paid = view.chain.find((r) => r.model === 'opencode-go/gpt-5.6-luna');
    assert.equal(paid.status, 'excluded');
    assert.match(paid.reason, /go quota spent · resets 1h 0m/);
    assert.equal(paid.bar.tone, 'err');
  });

  it('reports the fallback when both sides are blocked', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      // The old engine-only default; the new default includes external providers.
      options: { autoPreference: 'free-first', fallbackModel: 'modelselect/free-router', availableProviders: ['opencode', 'opencode-go'] },
      latchData: latch('opencode/gpt-5.6-luna-free', NOW + 3 * 3600 * 1000),
      registry: REGISTRY,
      usage: { go: { monthly: { percent: 100, limited: true } } },
      now: NOW,
    });
    assert.equal(view.pick, 'modelselect/free-router');
    assert.equal(view.pickSource, 'fallback');
    assert.match(view.pickNote, /All variants blocked.*Go quota spent.*free tier latched/);
    assert.equal(view.chain.some((r) => r.status === 'pick'), false);
  });

  it('includes external console providers by default', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: latch('opencode/gpt-5.6-luna-free', NOW + 3 * 3600 * 1000),
      registry: REGISTRY,
      usage: { go: { monthly: { percent: 100, limited: true } } },
      now: NOW,
    });
    // No allowlist set: the google variant (an external provider configured
    // in the console) is usable instead of being excluded as off-allowlist.
    const google = view.chain.find((r) => r.model === 'google/gpt-5.6-luna');
    assert.ok(google);
    assert.notEqual(google.status, 'excluded');
    assert.equal(view.pick, google.model);
    assert.equal(view.pickSource, 'chain');
  });

  it('applies the runtime inventory to the preview', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      configV2: V2_CONFIG,
      options: { autoPreference: 'free-first' },
      latchData: null,
      registry: REGISTRY,
      runtimeInventory: {
        fetchedAt: NOW,
        models: [
          { providerID: 'opencode-go', id: 'gpt-5.6-luna', enabled: true },
          { providerID: 'opencode', id: 'gpt-5.6-luna-free', enabled: false },
        ],
      },
      now: NOW,
    });
    assert.equal(view.pick, 'opencode-go/gpt-5.6-luna');
    const free = view.chain.find((r) => r.model === 'opencode/gpt-5.6-luna-free');
    assert.equal(free.status, 'excluded');
    assert.match(free.reason, /not in runtime inventory/);
  });
});

describe('models chain — exclusion evidence', () => {
  const entry = (ref, until) => ({
    ref,
    at: NOW - 60 * 1000,
    until,
    updatedAt: NOW - 30 * 1000,
    kind: 'free-exhausted',
    status: 429,
    source: 'http.response',
    count: 2,
    events: [{
      at: NOW - 60 * 1000,
      kind: 'free-exhausted',
      status: 429,
      source: 'http.response',
      message: 'Rate limit exceeded',
      body: 'HTTP 429: rate limit exceeded for the free tier',
    }],
  });

  it('attaches the redacted log and the gate to a latched row', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first' },
      latchData: latch('opencode/deepseek-free', NOW + 3 * 3600 * 1000),
      exclusionLog: { version: 1, entries: [entry('opencode/deepseek-free', NOW + 3 * 3600 * 1000)] },
      now: NOW,
    });
    const row = view.chain.find((r) => r.model === 'opencode/deepseek-free');
    assert.equal(row.status, 'excluded');
    assert.equal(row.gate, 'latch');
    assert.equal(row.exclusion.ref, 'opencode/deepseek-free');
    assert.equal(row.exclusion.status, 429);
    assert.match(row.logText, /model: opencode\/deepseek-free/);
    assert.match(row.logText, /cause: free-exhausted · gate: free-quota latch/);
    assert.match(row.logText, /status: HTTP 429/);
    assert.match(row.logText, /body:\nHTTP 429: rate limit exceeded for the free tier/);
  });

  it('ignores expired evidence but keeps the exclusion reason', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first' },
      latchData: latch('opencode/deepseek-free', NOW + 3 * 3600 * 1000),
      exclusionLog: { version: 1, entries: [entry('opencode/deepseek-free', NOW - 1)] },
      now: NOW,
    });
    const row = view.chain.find((r) => r.model === 'opencode/deepseek-free');
    assert.equal(row.status, 'excluded');
    assert.equal(row.gate, 'latch');
    assert.equal(row.exclusion, undefined);
    assert.equal(row.logText, undefined);
  });

  it('labels the global 429 backoff distinctly and uses its own deadline', () => {
    const sharedUntil = NOW + 10 * 60 * 1000;
    const evidenceUntil = NOW + 58 * 60 * 1000 + 2000;
    const unclassified = (ref) => ({
      ref,
      at: NOW - 30 * 1000,
      until: evidenceUntil,
      updatedAt: NOW - 30 * 1000,
      kind: 'transport',
      status: 503,
      source: 'retry',
      count: 2,
      events: [{
        at: NOW - 30 * 1000,
        kind: 'transport',
        status: 503,
        source: 'retry',
        message: 'modelselect proxy: upstream error 403 on ' + ref,
      }],
    });
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first' },
      latchData: { version: 2, models: { '*': { at: NOW - 30 * 1000, until: sharedUntil, kind: 'rate-limit', detail: 'http 429 (orcarouter/free)' } } },
      exclusionLog: { version: 1, entries: [unclassified('opencode/deepseek-free')] },
      now: NOW,
    });
    const row = view.chain.find((r) => r.model === 'opencode/deepseek-free');
    assert.equal(row.gate, 'shared-backoff');
    assert.match(row.logText, /cause: transport · gate: shared 429 backoff/);
    assert.match(row.logText, /expires: .* \(retry in 10m 0s\)/);
    assert.match(row.logText, /evidence until:/);
    assert.doesNotMatch(row.logText, /free-quota latch/);
    assert.doesNotMatch(row.logText, /retry in 58m/);
  });

  it('never calls an unlatched failure a free-quota latch', () => {
    const evidenceUntil = NOW + 60 * 60 * 1000;
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { autoPreference: 'free-first', tier: 'go' },
      latchData: null,
      exclusionLog: {
        version: 1,
        entries: [{
          ref: 'opencode-go/gemini-4-argon',
          at: NOW - 30 * 1000,
          until: evidenceUntil,
          updatedAt: NOW - 30 * 1000,
          kind: 'unknown',
          status: 403,
          source: 'retry',
          count: 2,
          events: [{ at: NOW - 30 * 1000, kind: 'unknown', status: 403, source: 'retry' }],
        }],
      },
      now: NOW,
    });
    const row = view.chain.find((r) => r.model === 'opencode-go/gemini-4-argon');
    assert.equal(row.gate, undefined);
    assert.match(row.logText, /cause: unknown/);
    assert.doesNotMatch(row.logText, /gate: free-quota latch/);
    assert.match(row.logText, /evidence until: .* \(log kept for 1h 0m\)/);
  });

  it('labels the maxCost gate and puts the cap in the copied log', () => {
    const view = computeModelsView({
      taskType: 'generic',
      catalogConfig: catalogConfig(),
      options: { tier: 'go', maxCost: 2 },
      latchData: null,
      exclusionLog: { version: 1, entries: [entry('opencode-go/gemini-4-argon', NOW + 3600 * 1000)] },
      now: NOW,
    });
    const row = view.chain.find((r) => r.model === 'opencode-go/gemini-4-argon');
    assert.equal(row.status, 'excluded');
    assert.equal(row.gate, 'maxCost');
    assert.match(row.logText, /gate: maxCost cap/);
    assert.match(row.logText, /maxCost: \$2\/1M/);
  });
});
