'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { unscoredRoutableModels, isScoredRef } = require('../src/shared/unscored');

const config = {
  endpoints: {
    'opencode/foo': 'chat',
    'opencode/bar': 'chat',
    'opencode/baz': 'tts',
    'opencode/qux': 'chat',
    'opencode/img': 'chat',
  },
  'task-types': {
    coding: {
      ranked: [{ model: 'foo', score: 90 }],
      go_ranked: [{ model: 'foo', score: 90 }],
      free_ranked: [],
    },
  },
};

const registry = {
  models: {
    foo: { variants: [{ provider: 'opencode', model: 'foo', score: 90, cost: 1 }] },
    bar: { variants: [{ provider: 'opencode', model: 'bar', score: null, cost: 2 }] },
    baz: { variants: [{ provider: 'opencode', model: 'baz', score: null, cost: 0 }] },
    qux: { variants: [{ provider: 'opencode', model: 'qux', score: null, cost: 5 }] },
    img: { variants: [{ provider: 'opencode', model: 'img', score: null, cost: 1, media_in: ['image'] }] },
  },
};

function avail(...refs) { return new Set(refs); }

function caps(ref) {
  if (ref === 'opencode/img') return ['image'];
  return ['text'];
}

test('scored model excluded', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/foo', 'opencode/bar') });
  assert.equal(out.find((x) => x.ref === 'opencode/foo'), undefined);
  assert.ok(out.find((x) => x.ref === 'opencode/bar'));
});

test('isScoredRef true for scored', () => {
  assert.equal(isScoredRef('opencode/foo', { config, registry }), true);
  assert.equal(isScoredRef('opencode/bar', { config, registry }), false);
});

test('-free normalization scores excluded', () => {
  const cfg = JSON.parse(JSON.stringify(config));
  cfg['task-types'].coding.ranked.push({ model: 'bar-free', score: 50 });
  // registry canonical bar should be scored now? canonicalModel strips -free -> bar
  assert.equal(isScoredRef('opencode/bar', { config: cfg, registry }), true);
});

test('endpoint routability exclusion', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/baz') });
  // baz endpoint tts -> excluded
  assert.equal(out.length, 0);
});

test('non-chat endpoint excluded even if routable-ish', () => {
  const cfg = { endpoints: { 'opencode/customx': 'custom' } };
  const reg = { models: { customx: { variants: [{ provider: 'opencode', model: 'customx', cost: 1 }] } } };
  const out = unscoredRoutableModels({ config: cfg, registry: reg, availability: avail('opencode/customx') });
  assert.equal(out.length, 0);
});

test('media filter', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/img', 'opencode/bar'), media: ['image'], capabilitiesFor: caps });
  // bar caps text only -> excluded for image
  assert.equal(out.find((x) => x.ref === 'opencode/bar'), undefined);
  assert.ok(out.find((x) => x.ref === 'opencode/img'));
});

test('availability filter', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/bar') });
  assert.equal(out.length, 1);
  assert.equal(out[0].ref, 'opencode/bar');
  const out2 = unscoredRoutableModels({ config, registry, availability: avail() });
  assert.equal(out2.length, 0);
});

test('maxCost filter', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/bar', 'opencode/qux'), maxCost: 3 });
  assert.equal(out.find((x) => x.ref === 'opencode/qux'), undefined);
  assert.ok(out.find((x) => x.ref === 'opencode/bar'));
});

test('dedupe by canonical', () => {
  const reg = { models: { bar: { variants: [{ provider: 'opencode', model: 'bar', cost: 2 }, { provider: 'other', model: 'bar', cost: 2 }] } } };
  const out = unscoredRoutableModels({ config, registry: reg, availability: avail('opencode/bar', 'other/bar') });
  // both canonical bar; dedupe -> one
  assert.equal(out.length, 1);
});

test('returns shape', () => {
  const out = unscoredRoutableModels({ config, registry, availability: avail('opencode/bar') });
  assert.deepEqual(Object.keys(out[0]).sort(), ['canonical', 'capabilities', 'model', 'provider', 'ref']);
});

test('null-score config row not excluded', () => {
  const cfg = JSON.parse(JSON.stringify(config));
  cfg['task-types'].coding.ranked.push({ model: 'bar', score: null });
  const out = unscoredRoutableModels({ config: cfg, registry, availability: avail('opencode/bar') });
  // bar has null score in config row, but is it still unscored? registry bar score null -> unscored, so included
  assert.ok(out.find((x) => x.ref === 'opencode/bar'));
});

test('object availability returns candidates', () => {
  const out = unscoredRoutableModels({ config, registry, availability: { models: ['opencode/bar'] } });
  assert.equal(out.length, 1);
  assert.equal(out[0].ref, 'opencode/bar');
});

test('unknown-cost maxCost fail-open', () => {
  const reg = { models: { bar: { variants: [{ provider: 'opencode', model: 'bar' }] } } };
  const out = unscoredRoutableModels({ config, registry: reg, availability: avail('opencode/bar'), maxCost: 3 });
  assert.ok(out.find((x) => x.ref === 'opencode/bar'));
});

test('all-falsy object availability yields no refs', () => {
  const out = unscoredRoutableModels({ config, registry, availability: { 'opencode/bar': false } });
  assert.equal(out.length, 0);
  const out2 = unscoredRoutableModels({ config, registry, availability: { models: { 'opencode/bar': null } } });
  assert.equal(out2.length, 0);
});

test('falsy availability values (0, empty string, NaN) excluded', () => {
  const out = unscoredRoutableModels({ config, registry, availability: { 'opencode/bar': 0 } });
  assert.equal(out.length, 0);
  const out2 = unscoredRoutableModels({ config, registry, availability: { 'opencode/bar': '' } });
  assert.equal(out2.length, 0);
  const out3 = unscoredRoutableModels({ config, registry, availability: { 'opencode/bar': NaN } });
  assert.equal(out3.length, 0);
  const out4 = unscoredRoutableModels({ config, registry, availability: { models: { 'opencode/bar': 0 } } });
  assert.equal(out4.length, 0);
  const out5 = unscoredRoutableModels({ config, registry, availability: { models: { 'opencode/bar': '' } } });
  assert.equal(out5.length, 0);
  const out6 = unscoredRoutableModels({ config, registry, availability: { models: { 'opencode/bar': NaN } } });
  assert.equal(out6.length, 0);
});
