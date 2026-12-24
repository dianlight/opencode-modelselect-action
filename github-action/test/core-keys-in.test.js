'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CORE = path.join(__dirname, '..', '..', 'core');
const { keysIn } = require(path.join(CORE, 'chain.js'));

describe('keysIn cache invalidation', () => {
  it('returns the identical cached Set for an unchanged array', () => {
    const arr = ['a/b', 'c/d'];
    const first = keysIn(arr);
    const second = keysIn(arr);
    assert.equal(first, second);
  });

  it('rebuilds after in-place push', () => {
    const arr = ['a/b'];
    const before = keysIn(arr);
    const beforeSize = before.size;
    arr.push('c/d');
    const after = keysIn(arr);
    assert.notEqual(after, before);
    assert.ok(after.size > beforeSize);
    assert.ok(after.has('c/d'));
  });

  it('rebuilds after in-place splice', () => {
    const arr = ['a/b', 'c/d', 'e/f'];
    const before = keysIn(arr);
    arr.splice(1, 1);
    const after = keysIn(arr);
    assert.notEqual(after, before);
    assert.ok(!after.has('c/d'));
  });

  it('rebuilds after index assignment', () => {
    const arr = ['a/b', 'c/d'];
    const before = keysIn(arr);
    arr[1] = 'x/y';
    const after = keysIn(arr);
    assert.notEqual(after, before);
    assert.ok(after.has('x/y'));
    assert.ok(!after.has('c/d'));
  });

  it('rebuilds Set after add', () => {
    const s = new Set(['a/b']);
    const before = keysIn(s);
    s.add('c/d');
    const after = keysIn(s);
    assert.notEqual(after, before);
    assert.ok(after.has('c/d'));
  });

  it('rebuilds Map after mutation', () => {
    const m = new Map([['a/b', 1]]);
    const before = keysIn(m);
    m.set('c/d', 2);
    const after = keysIn(m);
    assert.notEqual(after, before);
  });
});
