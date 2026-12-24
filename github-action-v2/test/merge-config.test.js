'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mod = require('../src/index.js');
// Canonical temp root: macOS /var is a symlink to /private/var, and the config
// writer refuses symlink components from the filesystem root downwards.
const TMP = fs.realpathSync(os.tmpdir());
const PLUGIN = '/plugin/modelselect';

function tmp(prefix = 'modelselect-merge-') {
  return fs.mkdtempSync(path.join(TMP, prefix));
}

function merge(file, overrides = {}) {
  const options = { taskType: 'review', tier: 'free', ...(overrides.options ?? {}) };
  const permissions = overrides.permissions ?? [];
  const websearch = 'websearch' in overrides ? overrides.websearch : undefined;
  return mod.mergeConfig(file, PLUGIN, options, permissions, websearch);
}

function warnings(fn) {
  const orig = console.log;
  const seen = [];
  console.log = (...args) => seen.push(args.join(' '));
  try {
    return { result: fn(), seen };
  } finally {
    console.log = orig;
  }
}

function tempFiles(dir) {
  return fs.readdirSync(dir).filter((name) => name.includes('.tmp-'));
}

describe('mergeConfig symlink-safe config read/write', () => {
  it('refuses a symlinked final component and leaves the sentinel unchanged', () => {
    const dir = tmp();
    const sentinel = path.join(dir, 'sentinel.json');
    const original = '{"keep":true}\n';
    fs.writeFileSync(sentinel, original);
    const config = path.join(dir, 'opencode.json');
    fs.symlinkSync(sentinel, config);

    const { result, seen } = warnings(() => merge(config));
    assert.equal(result, false);
    assert.ok(seen.some((line) => line.includes('::warning::') && line.includes('Refusing')));
    assert.equal(fs.readFileSync(sentinel, 'utf8'), original);
    assert.equal(fs.lstatSync(config).isSymbolicLink(), true);
    assert.deepEqual(tempFiles(dir), []);
  });

  it('refuses a symlinked parent directory (existing and would-be-created targets)', () => {
    const dir = tmp();
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    const sentinel = path.join(real, 'opencode.json');
    const original = '{"keep":true}\n';
    fs.writeFileSync(sentinel, original);
    const link = path.join(dir, 'opencode');
    fs.symlinkSync(real, link);

    assert.equal(warnings(() => merge(path.join(link, 'opencode.json'))).result, false);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), original);
    assert.equal(
      warnings(() => merge(path.join(link, 'sub', 'opencode.json'))).result,
      false,
    );
    assert.equal(fs.existsSync(path.join(real, 'sub')), false);
    assert.deepEqual(tempFiles(dir), []);
    assert.deepEqual(tempFiles(real), []);
  });

  it('refuses a symlinked intermediate component', () => {
    const dir = tmp();
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    const link = path.join(dir, 'mid');
    fs.symlinkSync(real, link);
    const config = path.join(link, 'deep', 'opencode.json');

    assert.throws(() => mod.assertNoSymlinkComponents(config), (err) => err.code === 'ELOOP');
    assert.equal(warnings(() => merge(config)).result, false);
    assert.equal(fs.existsSync(path.join(real, 'deep')), false);
    assert.deepEqual(tempFiles(dir), []);
    assert.deepEqual(tempFiles(real), []);
  });

  it('merges a normal config and writes it atomically with mode 0600', () => {
    const dir = tmp();
    const config = path.join(dir, '.config', 'opencode', 'opencode.json');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify({
      theme: 'dark',
      plugins: [
        { package: 'other/pkg', options: { a: 1 } },
        { package: PLUGIN, options: { stale: true } },
      ],
      permissions: [{ action: 'read', resource: '*', effect: 'ask' }],
    }));
    const rules = [{ action: 'read', resource: '/tmp/*', effect: 'allow' }];

    assert.equal(merge(config, { permissions: rules, websearch: false }), true);
    const parsed = JSON.parse(fs.readFileSync(config, 'utf8'));
    assert.equal(parsed.theme, 'dark');
    assert.deepEqual(parsed.plugins, [
      { package: 'other/pkg', options: { a: 1 } },
      { package: PLUGIN, options: { taskType: 'review', tier: 'free' } },
    ]);
    assert.deepEqual(parsed.permissions, [
      { action: 'read', resource: '*', effect: 'ask' },
      ...rules,
    ]);
    assert.equal(parsed.websearch, false);
    assert.equal(fs.statSync(config).mode & 0o777, 0o600);
    assert.equal(mod.assertNoSymlinkComponents(config), undefined);
    assert.deepEqual(tempFiles(path.dirname(config)), []);
  });

  it('creates missing directories and returns {} for a missing config', () => {
    const dir = tmp();
    assert.deepEqual(mod.readJsonConfig(path.join(dir, 'missing', 'opencode.json')), {});
    const config = path.join(dir, 'nested', 'opencode.json');
    assert.equal(merge(config), true);
    assert.equal(fs.statSync(config).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).plugins[0].package, PLUGIN);
  });

  it('cleans up the temp file on a failed atomic rename', () => {
    const dir = tmp();
    const config = path.join(dir, 'opencode.json');
    const origRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = () => {
      calls += 1;
      throw new Error('simulated rename failure');
    };
    try {
      assert.equal(warnings(() => merge(config)).result, false);
    } finally {
      fs.renameSync = origRename;
    }
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(config), false);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('leaves invalid JSON untouched', () => {
    const dir = tmp();
    const config = path.join(dir, 'opencode.json');
    const original = '// jsonc with comments\n{"theme":"dark"}\n';
    fs.writeFileSync(config, original);

    const { result, seen } = warnings(() => merge(config));
    assert.equal(result, false);
    assert.equal(fs.readFileSync(config, 'utf8'), original);
    assert.ok(seen.some((line) => line.includes('not plain JSON')));
    assert.deepEqual(tempFiles(dir), []);
  });

  it('refuses a directory at the config path', () => {
    const dir = tmp();
    const config = path.join(dir, 'opencode.json');
    fs.mkdirSync(config);
    const keep = path.join(config, 'keep.txt');
    fs.writeFileSync(keep, 'keep');

    const { result, seen } = warnings(() => merge(config));
    assert.equal(result, false);
    assert.equal(fs.statSync(config).isDirectory(), true);
    assert.equal(fs.readFileSync(keep, 'utf8'), 'keep');
    assert.ok(seen.some((line) => line.includes('not a regular file')));
    assert.deepEqual(tempFiles(dir), []);
  });

  it('canonicalizes a symlinked base dir while keeping symlinks inside the subpath refused', () => {
    const dir = tmp();
    const realBase = path.join(dir, 'real');
    const alias = path.join(dir, 'var'); // simulates macOS /var -> /private/var
    fs.mkdirSync(realBase);
    fs.symlinkSync(realBase, alias);

    const base = mod.canonical(alias);
    assert.equal(base, realBase);
    const config = path.join(base, '.config', 'opencode', 'opencode.json');
    assert.equal(warnings(() => merge(config)).result, true);
    assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).plugins[0].package, PLUGIN);

    const sentinel = path.join(dir, 'sentinel.json');
    const original = '{"keep":true}\n';
    fs.writeFileSync(sentinel, original);
    fs.unlinkSync(config);
    fs.symlinkSync(sentinel, config);
    assert.equal(warnings(() => merge(config)).result, false);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), original);
  });

  it('treats a literal JSON null config as an empty object', () => {
    const dir = tmp();
    const config = path.join(dir, 'opencode.json');
    fs.writeFileSync(config, 'null\n');
    assert.deepEqual(mod.readJsonConfig(config), {});
    assert.equal(merge(config), true);
    assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).plugins[0].package, PLUGIN);
  });

  it('preserves partial-success semantics across multiple config paths', () => {
    const dir = tmp();
    const sentinel = path.join(dir, 'sentinel.json');
    fs.writeFileSync(sentinel, '{"keep":true}\n');
    const symlink = path.join(dir, 'linked.json');
    fs.symlinkSync(sentinel, symlink);
    const normal = path.join(dir, 'writable', 'opencode.json');

    const written = warnings(() => [
      merge(symlink),
      merge(normal),
    ]).result;
    assert.deepEqual(written, [false, true]);
    assert.equal(written.some(Boolean), true);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), '{"keep":true}\n');
    assert.equal(JSON.parse(fs.readFileSync(normal, 'utf8')).plugins[0].package, PLUGIN);

    const allBlocked = warnings(() => [merge(symlink), merge(symlink)]).result;
    assert.deepEqual(allBlocked, [false, false]);
    assert.equal(allBlocked.some(Boolean), false);
  });
});
