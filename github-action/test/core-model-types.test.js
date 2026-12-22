'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CORE = path.join(__dirname, '..', '..', 'core');
const { normalizeModelTypes, catalogRows, indexCatalog, flattenInventoryRows } = require(path.join(CORE, 'catalog.js'));
const { taskEntryV2, modelEntry, variantRows, buildV2Chain } = require(path.join(CORE, 'registry.js'));
const { buildChain, exclusionReason } = require(path.join(CORE, 'chain.js'));
const { isVirtualModelRef, VIRTUAL_ID_RE } = require(path.join(CORE, 'routing.js'));

describe('model type normalization', () => {
  it('defaults missing/unknown to text', () => {
    assert.deepEqual(normalizeModelTypes(undefined), ['text']);
    assert.deepEqual(normalizeModelTypes(null), ['text']);
    assert.deepEqual(normalizeModelTypes(''), ['text']);
    assert.deepEqual(normalizeModelTypes('foo'), ['text']);
    assert.deepEqual(normalizeModelTypes(['foo', 'bar']), ['text']);
  });
  it('normalizes known types case-insensitively and dedups', () => {
    assert.deepEqual(normalizeModelTypes(['TTS', 'tts', 'Vision']), ['tts', 'vision']);
  });
});

describe('catalog model_types propagation', () => {
  it('flattenInventoryRows carries model_types from variants', () => {
    const rows = flattenInventoryRows([{
      id: 'm', variants: [
        { provider: 'p', model: 'm1', model_types: ['TTS'] },
        { provider: 'p2', model: 'm2' },
      ],
    }]);
    assert.deepEqual(rows[0].model_types, ['tts']);
    assert.deepEqual(rows[1].model_types, ['text']);
  });
  it('indexCatalog normalizes model_types', () => {
    const idx = indexCatalog([{ provider: 'p', id: 'm', model_types: ['Vision'] }]);
    const row = idx.get('m')?.[0] || Array.from(idx.values())[0]?.[0];
    assert.deepEqual(row.model_types, ['vision']);
    assert.deepEqual(row.modelTypes, ['vision']);
  });
});

describe('registry intersection gate', () => {
  const REGISTRY = {
    models: {
      'm': {
        id: 'm',
        variants: [
          { provider: 'p1', model: 'm', model_types: ['tts'] },
          { provider: 'p2', model: 'm', model_types: ['text'] },
        ],
      },
    },
  };
  it('match keeps matching variants', () => {
    const chain = buildV2Chain({ taskEntry: { model: 'm', model_types: ['tts'] }, registry: REGISTRY });
    assert.deepEqual(chain.map((r) => r.provider), ['p1']);
  });
  it('no match yields empty', () => {
    const chain = buildV2Chain({ taskEntry: { model: 'm', model_types: ['video'] }, registry: REGISTRY });
    assert.deepEqual(chain, []);
  });
  it('absent metadata behaves as today (no filter)', () => {
    const chain = buildV2Chain({ taskEntry: { model: 'm' }, registry: REGISTRY });
    assert.equal(chain.length, 2);
  });
});

describe('chain v1 model type gate', () => {
  it('filters by modelTypes when present', () => {
    const catalog = [{ provider: 'p1', id: 'm', model_types: ['tts'] }, { provider: 'p2', id: 'm', model_types: ['text'] }];
    const entry = { ranked: [{ model: 'm', score: 1 }] };
    const chain = buildChain({ entry, catalog, modelTypes: ['tts'] });
    assert.deepEqual(chain.map((c) => c.provider), ['p1']);
    const all = buildChain({ entry, catalog });
    assert.equal(all.length, 2);
  });
  it('exclusionReason reports mismatch', () => {
    const row = { provider: 'p', model_types: ['text'] };
    assert.equal(exclusionReason(row, { modelTypes: ['video'] }), 'model type mismatch');
  });
});

describe('protocol gate (route label vs wire protocol)', () => {
  const REGISTRY = {
    models: {
      m: {
        id: 'm',
        variants: [
          { provider: 'p1', model: 'm', protocol: 'decisions' },
          { provider: 'p2', model: 'm', protocol: 'chat' },
        ],
      },
    },
  };
  it('variantRows carries protocol', () => {
    const rows = variantRows(REGISTRY.models.m);
    assert.deepEqual(rows.map((r) => r.protocol), ['decisions', 'chat']);
  });
  it('excludes a decisions variant from a chat path', () => {
    const chain = buildV2Chain({ taskEntry: { model: 'm' }, registry: REGISTRY, protocol: 'chat' });
    assert.deepEqual(chain.map((r) => r.provider), ['p2']);
  });
  it('keeps every variant when no dispatch protocol is given', () => {
    const chain = buildV2Chain({ taskEntry: { model: 'm' }, registry: REGISTRY });
    assert.deepEqual(chain.map((r) => r.provider), ['p1', 'p2']);
  });
  it('exclusionReason names the incompatible protocol', () => {
    assert.equal(
      exclusionReason({ provider: 'p', id: 'm', protocol: 'decisions' }, { protocol: 'chat' }),
      'protocol incompatible (decisions)',
    );
  });
  it('keeps an unknown protocol fail-open', () => {
    assert.equal(exclusionReason({ provider: 'p', id: 'm' }, { protocol: 'chat' }), null);
  });
  it('accepts translatable protocols on the proxy path', () => {
    assert.equal(exclusionReason({ provider: 'p', id: 'm', protocol: 'messages' }, { protocol: 'chat' }), null);
  });
});

describe('virtual id regex', () => {
  const ids = ['auto-tts','auto-speech','auto-embedding','auto-music','auto-decision','auto-router','auto-tool-call','auto-image','auto-video','auto-transcription','auto-rosetta','auto-free-first','auto-go-first','auto-small'];
  for (const id of ids) {
    it(`matches ${id}`, () => {
      assert.equal(VIRTUAL_ID_RE.test(id), true);
      assert.equal(isVirtualModelRef('modelselect/' + id), true);
    });
  }
  it('does not match arbitrary', () => {
    assert.equal(VIRTUAL_ID_RE.test('auto-foo'), false);
    assert.equal(isVirtualModelRef('modelselect/auto-foo'), false);
  });
});