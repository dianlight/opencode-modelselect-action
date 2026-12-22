'use strict';

/**
 * Effective model limits behind a routing alias (core/catalog.js
 * `effectiveLimit`): the pick row keeps the alias identity, only the
 * context/completion numbers resolve to the concrete model.
 *
 * Precedence: gateway model list -> local catalog -> documented fallback.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { indexCatalog, effectiveLimit } = require('../src/shared/core/catalog');

const catalog = {
  models: [
    { provider: 'opencode', id: 'muse-spark-1.3-free', canonical: 'muse-spark-1-3', context: 200000, output: 64000 },
    { provider: 'opencode', id: 'plain-model', canonical: 'plain-model', context: 128000 },
  ],
};

describe('effectiveLimit', () => {
  it('resolves a tier-suffixed alias to the concrete catalog model', () => {
    const index = indexCatalog(catalog);
    const hit = effectiveLimit({ index, model: 'opencode/muse-spark-1.3-free' });
    assert.equal(hit.source, 'catalog');
    assert.equal(hit.context, 200000);
    assert.equal(hit.output, 64000);
  });

  it('prefers the gateway model list over the local catalog', () => {
    const index = indexCatalog(catalog);
    const hit = effectiveLimit({
      index,
      model: 'opencode/muse-spark-1.3-free',
      gateway: [{ providerID: 'opencode', id: 'muse-spark-1.3', limit: { context: 400000, output: 32000 } }],
    });
    assert.equal(hit.source, 'gateway');
    assert.equal(hit.context, 400000);
    assert.equal(hit.output, 32000);
  });

  it('falls through a gateway row that carries no limit for the model', () => {
    const index = indexCatalog(catalog);
    const hit = effectiveLimit({
      index,
      model: 'opencode/muse-spark-1.3-free',
      gateway: [{ providerID: 'opencode', id: 'other-model', limit: { context: 999999 } }],
    });
    // Loose gateway rows only answer when nothing narrows them; a named
    // model that the gateway list does not carry resolves through the
    // catalog instead of borrowing another model's window.
    assert.equal(hit.source, 'catalog');
    assert.equal(hit.context, 200000);
  });

  it('returns no limit when both layers are absent (fail open)', () => {
    const hit = effectiveLimit({ index: indexCatalog(catalog), model: 'opencode/unknown-model' });
    assert.equal(hit.source, null);
    assert.equal(hit.context, null);
    assert.equal(hit.output, null);
  });

  it('keeps the documented fallback when nothing else answers', () => {
    const hit = effectiveLimit({
      index: null,
      model: 'opencode/unknown-model',
      fallbackContext: 1000,
      fallbackOutput: 100,
    });
    assert.deepEqual(hit, { context: 1000, output: 100, source: 'fallback' });
  });

  it('reads gateway context_length and max_completion_tokens', () => {
    const index = indexCatalog(catalog);
    const hit = effectiveLimit({
      index,
      model: 'opencode/muse-spark-1.3-free',
      gateway: [{ providerID: 'opencode', id: 'muse-spark-1.3', context_length: 1000000, max_completion_tokens: 64000 }],
    });
    assert.equal(hit.source, 'gateway');
    assert.equal(hit.context, 1000000);
    assert.equal(hit.output, 64000);
  });

  it('reads limit boxes as well as flat context/output fields', () => {
    const index = indexCatalog({ models: [{ provider: 'p', id: 'm', canonical: 'm', context: 5000 }] });
    const hit = effectiveLimit({
      index,
      model: 'p/m',
      gateway: [{ providerID: 'p', id: 'm', limit: { context: 9000, output: 900 } }],
    });
    assert.equal(hit.source, 'gateway');
    assert.equal(hit.context, 9000);
    assert.equal(hit.output, 900);
  });
});
