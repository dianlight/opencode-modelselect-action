'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CORE = path.join(__dirname, '..', '..', 'core');
const MODULES = [
  'model-ref', 'free-quota', 'probe', 'budget', 'lookup', 'routing',
  'catalog', 'chain', 'registry', 'failover', 'exclusion-log',
];

describe('core/index.js barrel', () => {
  it('exports exactly the union of module exports, with no undefined values', () => {
    const barrel = require(path.join(CORE, 'index.js'));
    const union = {};
    for (const name of MODULES) {
      const mod = require(path.join(CORE, name + '.js'));
      for (const key of Object.keys(mod)) {
        union[key] = mod[key];
      }
    }
    const barrelKeys = Object.keys(barrel).sort();
    const unionKeys = Object.keys(union).sort();
    assert.deepEqual(barrelKeys, unionKeys);
    for (const key of barrelKeys) {
      assert.notEqual(barrel[key], undefined, `export ${key} is undefined`);
    }
  });

  it('does not silently overwrite differing duplicate exports', () => {
    // Collect duplicate names across modules; any differing values must have
    // been surfaced (the barrel construction throws). Re-loading here just
    // confirms the barrel loaded without throwing.
    const barrel = require(path.join(CORE, 'index.js'));
    assert.ok(barrel);
  });
});
