'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CORE = path.join(__dirname, '..', '..', 'core');
const { indexCatalog, rowsForModel, canonicalModel } = require(path.join(CORE, 'catalog.js'));

describe('rowsForModel suffix buckets', () => {
  it('matches old linear scan on suffix collisions', () => {
    const catalog = {
      models: [
        { provider: 'p', id: 'model-a-20240101', canonical: 'model-a-20240101' },
        { provider: 'p', id: 'model-a', canonical: 'model-a' },
        { provider: 'p', id: 'model-a-free', canonical: 'model-a' },
        { provider: 'p', id: 'snap-model-a', canonical: 'snap-model-a' },
        { provider: 'p', id: 'x-model-a-extra', canonical: 'x-model-a-extra' },
      ],
    };
    const idx = indexCatalog(catalog);
    const oldScan = (index, model) => {
      if (!index || !index.size) return [];
      const raw = String(model == null ? '' : model).trim();
      if (!raw) return [];
      const direct = index.get(raw.toLowerCase());
      if (direct) return direct;
      const canonical = canonicalModel(raw);
      if (!canonical) return [];
      if (index.has(canonical)) return index.get(canonical);
      const out = [];
      for (const [key, rows] of index) {
        if (key === canonical || key.endsWith(`-${canonical}`) || canonical.endsWith(`-${key}`)) {
          out.push(...rows);
        }
      }
      return out;
    };
    const queries = ['model-a-20240101', 'model-a', 'model-a-free', 'model-a-unknown', 'snap-model-a', 'foo-model-a', 'model-a-extra', 'nope', 'model-a-20240101-suffix'];
    for (const q of queries) {
      const a = rowsForModel(idx, q).map((r) => r.id);
      const b = oldScan(idx, q).map((r) => r.id);
      assert.deepEqual(a, b, `mismatch for ${q}`);
    }
  });

  it('handles multiple variants per canonical', () => {
    const catalog = {
      models: [
        { provider: 'opencode', id: 'm', canonical: 'm' },
        { provider: 'google', id: 'm', canonical: 'm' },
      ],
    };
    const idx = indexCatalog(catalog);
    assert.equal(rowsForModel(idx, 'm').length, 2);
  });

  it('returns [] for missing canonical match', () => {
    const catalog = { models: [{ provider: 'p', id: 'a', canonical: 'a' }] };
    const idx = indexCatalog(catalog);
    assert.deepEqual(rowsForModel(idx, 'zzz-nope-xyz'), []);
  });
});
