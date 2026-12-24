'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PKG = path.join(ROOT, 'package.json');
const CI = path.join(ROOT, '..', '.github', 'workflows', 'lint-yaml.yml');

describe('bundle staleness gate', () => {
  it('declares a check:stale script that builds and diffs the bundles', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'));
    const script = pkg.scripts && pkg.scripts['check:stale'];
    assert.ok(typeof script === 'string' && script.length > 0, 'check:stale script missing');
    assert.match(script, /bun run build/);
    assert.match(script, /git diff/);
    for (const bundle of ['service/main.js', 'panel/main.js', 'background/main.js']) {
      assert.ok(script.includes(bundle), `script must cover ${bundle}`);
    }
  });

  it('CI fails fast when committed bundles differ from a fresh build', () => {
    const yaml = fs.readFileSync(CI, 'utf8');
    assert.match(yaml, /Check committed bundles match a fresh build/);
    assert.match(yaml, /Committed bundles do not match a fresh build/);
    assert.doesNotMatch(yaml, /Commit rebuilt bundles if stale/);
  });

  it('committed bundles exist', () => {
    for (const bundle of ['service/main.js', 'panel/main.js', 'background/main.js']) {
      assert.ok(fs.existsSync(path.join(ROOT, bundle)), `${bundle} missing`);
    }
  });
});
