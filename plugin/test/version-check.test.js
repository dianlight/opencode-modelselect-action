'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { versionAtLeast } = require('../src/shared/version-check');

describe('shared/version-check versionAtLeast', () => {
  it('returns true when equal', () => {
    assert.equal(versionAtLeast('2.4.4', '2.4.4'), true);
    assert.equal(versionAtLeast('1.0.0', '1.0.0'), true);
  });

  it('returns true when above floor', () => {
    assert.equal(versionAtLeast('2.4.5', '2.4.4'), true);
    assert.equal(versionAtLeast('3.0.0', '2.4.4'), true);
    assert.equal(versionAtLeast('2.5.0', '2.4.4'), true);
  });

  it('returns false when below floor', () => {
    assert.equal(versionAtLeast('2.4.3', '2.4.4'), false);
    assert.equal(versionAtLeast('2.3.9', '2.4.4'), false);
    assert.equal(versionAtLeast('1.9.9', '2.4.4'), false);
  });

  it('strips leading v', () => {
    assert.equal(versionAtLeast('v2.4.4', '2.4.4'), true);
    assert.equal(versionAtLeast('2.4.4', 'v2.4.4'), true);
    assert.equal(versionAtLeast('V2.4.3', '2.4.4'), false);
  });

  it('ignores prerelease suffix', () => {
    assert.equal(versionAtLeast('2.4.4-rc.1', '2.4.4'), true);
    assert.equal(versionAtLeast('2.4.4', '2.4.4-rc.1'), true);
    assert.equal(versionAtLeast('2.4.3-rc.1', '2.4.4'), false);
  });

  it('treats missing/non-numeric segments as 0', () => {
    assert.equal(versionAtLeast('2.4', '2.4.0'), true);
    assert.equal(versionAtLeast('2.4', '2.4.1'), false);
    assert.equal(versionAtLeast('abc', '0.0.0'), true);
    assert.equal(versionAtLeast(null, '1.0.0'), false);
    assert.equal(versionAtLeast(undefined, '1.0.0'), false);
    assert.equal(versionAtLeast('', '0.0.0'), true);
  });

  it('handles short/long versions (only first three segments)', () => {
    assert.equal(versionAtLeast('2.4.4.5', '2.4.4'), true);
    assert.equal(versionAtLeast('2.4.4', '2.4.4.5'), true);
    assert.equal(versionAtLeast('1.2.3.4', '1.2.3.9'), true);
  });

  it('returns true when floor has fewer segments than actual? edge', () => {
    // floor shorter: loop over minimum length
    assert.equal(versionAtLeast('2.4', '2.4'), true);
    assert.equal(versionAtLeast('2.3', '2.4'), false);
  });
});