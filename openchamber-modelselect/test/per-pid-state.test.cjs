'use strict';

/**
 * Per-pid state files (`service/src/store.js`).
 *
 * Every service instance writes its own `last-project-<pid>.json` so two live
 * services never clobber each other's `directory` / `at`. The legacy
 * `last-project.json` remains read-only, `readMergedState()` merges all of them
 * (highest `at` wins for `directory`, union of TTL-pruned `directories`), and
 * dead/old per-pid files are pruned on hydration. `MODELSELECT_STATE_FILE`
 * pins one exact path with no scan or pruning.
 */

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let store;
let root;
let stateDir;
const origTmpdir = process.env.TMPDIR;
const origOverride = process.env.MODELSELECT_STATE_FILE;
const DAY = 24 * 60 * 60 * 1000;

function writeJson(file, value, mtimeMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  if (mtimeMs !== undefined) fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

function deadPid() {
  for (let pid = 800000; pid < 810000; pid += 1) {
    if (!isAlive(pid)) return pid;
  }
  throw new Error('could not find a dead pid');
}

before(async () => {
  store = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'store.js')).href);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-state-'));
  stateDir = path.join(root, 'openchamber-modelselect');
  fs.mkdirSync(stateDir, { recursive: true });
  process.env.TMPDIR = root;
  delete process.env.MODELSELECT_STATE_FILE;
});

beforeEach(() => {
  delete process.env.MODELSELECT_STATE_FILE;
  for (const name of fs.readdirSync(stateDir)) {
    fs.rmSync(path.join(stateDir, name), { recursive: true, force: true });
  }
});

after(() => {
  if (origTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = origTmpdir;
  if (origOverride === undefined) delete process.env.MODELSELECT_STATE_FILE;
  else process.env.MODELSELECT_STATE_FILE = origOverride;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('per-pid state files', () => {
  it('pins one exact path with no scan when MODELSELECT_STATE_FILE is set', async () => {
    const now = Date.now();
    const override = path.join(root, 'override-dir', 'custom.json');
    process.env.MODELSELECT_STATE_FILE = override;
    assert.equal(store.stateFile(), override);
    assert.equal(store.LAST_PROJECT_FILE.length > 0, true, 'LAST_PROJECT_FILE alias kept');
    assert.deepEqual(await store.listStateFiles(), [override]);

    // Other state files exist, but must not be scanned or pruned.
    writeJson(path.join(stateDir, 'last-project.json'), { directory: '/p/legacy', at: now, directories: { '/p/legacy': now } });
    writeJson(path.join(stateDir, 'last-project-999999.json'), { directory: '/p/other', at: now + 1000, directories: { '/p/other': now + 1000 } });

    await store.rememberProject('/p/override');
    await store.rememberDirectory('/p/override-extra');
    assert.deepEqual(JSON.parse(fs.readFileSync(override, 'utf8')).directories['/p/override-extra'] > 0, true);

    const merged = await store.readMergedState();
    assert.equal(merged.directory, '/p/override');
    assert.ok('/p/override' in merged.directories);
    assert.ok('/p/override-extra' in merged.directories);
    assert.equal('/p/legacy' in merged.directories, false, 'no scan when overridden');
    assert.equal('/p/other' in merged.directories, false, 'no scan when overridden');
    assert.equal(await store.pruneStaleStateFiles(), 0, 'override path is never pruned');
    assert.equal(fs.existsSync(path.join(stateDir, 'last-project-999999.json')), true);
  });

  it('writes only own last-project-<pid>.json and reads legacy last-project.json read-only', async () => {
    const now = Date.now();
    const legacy = path.join(stateDir, 'last-project.json');
    const legacyBody = { directory: '/p/legacy', at: now - 5000, directories: { '/p/legacy': now - 5000 } };
    writeJson(legacy, legacyBody);

    assert.equal(store.stateFile(), path.join(stateDir, 'last-project-' + process.pid + '.json'));
    assert.equal(await store.lastProject(), '/p/legacy', 'legacy directory is the fallback');
    assert.deepEqual(await store.seenDirectoriesPersisted(), ['/p/legacy']);

    await store.rememberProject('/p/own');
    await store.rememberDirectory('/p/own-extra');

    assert.deepEqual(
      fs.readdirSync(stateDir).sort(),
      ['last-project-' + process.pid + '.json', 'last-project.json']
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(legacy, 'utf8')), legacyBody, 'legacy file untouched');
    assert.equal(await store.lastProject(), '/p/own', 'newer own state wins');
    const persisted = (await store.seenDirectoriesPersisted()).sort();
    assert.deepEqual(persisted, ['/p/legacy', '/p/own', '/p/own-extra']);
  });

  it('merges distinct instances: highest-at directory, union of directories, 30-day TTL prune', async () => {
    const now = Date.now();
    writeJson(path.join(stateDir, 'last-project.json'), {
      directory: '/p/legacy', at: now - 4000,
      directories: { '/p/legacy': now - 4000, '/p/expired': now - 31 * DAY, 'relative': now },
    });
    writeJson(path.join(stateDir, 'last-project-810001.json'), {
      directory: '/p/instance-a', at: now - 2000,
      directories: { '/p/a': now - 1000, '/p/shared': now - 3000 },
    });
    writeJson(path.join(stateDir, 'last-project-810002.json'), {
      directory: '/p/instance-b', at: now - 500,
      directories: { '/p/b': now - 500, '/p/shared': now - 100 },
    });
    await store.rememberDirectory('/p/own');

    const files = await store.listStateFiles();
    assert.equal(files.length, 4);
    assert.equal(files[files.length - 1], store.stateFile(), 'own file is last');

    const merged = await store.readMergedState(now);
    assert.equal(merged.directory, '/p/instance-b', 'highest at wins');
    assert.equal(merged.at, now - 500);
    assert.deepEqual(Object.keys(merged.directories).sort(), [
      '/p/a', '/p/b', '/p/legacy', '/p/own', '/p/shared'
    ]);
    assert.equal(merged.directories['/p/shared'], now - 100, 'newest timestamp per key');
    assert.equal('/p/expired' in merged.directories, false, '30-day TTL prune');
    assert.equal('relative' in merged.directories, false, 'relative paths ignored');
    assert.equal(await store.lastProject(), '/p/instance-b');
    assert.deepEqual((await store.seenDirectoriesPersisted()).sort(), Object.keys(merged.directories).sort());
  });

  it('prunes per-pid files for dead pids or mtime > 30 days, keeping live and legacy files', async () => {
    const now = Date.now();
    const dead = deadPid();
    const deadFresh = path.join(stateDir, 'last-project-' + dead + '.json');
    const deadOld = path.join(stateDir, 'last-project-' + (dead + 1) + '.json');
    const legacy = path.join(stateDir, 'last-project.json');
    const unrelated = path.join(stateDir, 'other.json');
    writeJson(deadFresh, { directory: '/p/dead-fresh', at: now - 1000, directories: { '/p/dead-fresh': now - 1000 } }, now - 1000);
    writeJson(deadOld, { directory: '/p/dead-old', at: now - 40 * DAY, directories: { '/p/dead-old': now - 40 * DAY } }, now - 40 * DAY);
    writeJson(legacy, { directory: '/p/legacy', at: now - 40 * DAY, directories: { '/p/legacy': now - 40 * DAY } }, now - 40 * DAY);
    writeJson(unrelated, { directory: '/p/unrelated', at: now - 40 * DAY }, now - 40 * DAY);

    // Two live processes: one fresh file and one old-mtime file for live pids.
    const liveA = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    const liveB = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    try {
      const liveFresh = path.join(stateDir, 'last-project-' + liveA.pid + '.json');
      const liveOld = path.join(stateDir, 'last-project-' + liveB.pid + '.json');
      writeJson(liveFresh, { directory: '/p/live-fresh', at: now - 2000, directories: { '/p/live-fresh': now - 2000 } }, now - 2000);
      writeJson(liveOld, { directory: '/p/live-old', at: now - 40 * DAY, directories: { '/p/live-old': now - 40 * DAY } }, now - 40 * DAY);
      await store.rememberProject('/p/own');

      const removed = await store.pruneStaleStateFiles(now);
      assert.equal(removed, 3, 'dead fresh, dead old and live old-mtime files removed');
      assert.equal(fs.existsSync(deadFresh), false);
      assert.equal(fs.existsSync(deadOld), false);
      assert.equal(fs.existsSync(liveOld), false);
      assert.equal(fs.existsSync(liveFresh), true, 'live fresh pid file kept');
      assert.equal(fs.existsSync(store.stateFile()), true, 'own state kept');
      assert.equal(fs.existsSync(legacy), true, 'legacy file is read-only, never pruned');
      assert.equal(fs.existsSync(unrelated), true, 'unrelated files untouched');
    } finally {
      liveA.kill('SIGTERM');
      liveB.kill('SIGTERM');
    }
  });
});

describe('service hydration', () => {
  it('prunes stale per-pid state files when the bundle starts', async () => {
    const { makeFixture } = require('./helpers/service.cjs');
    const fixture = makeFixture();
    const bundle = path.join(__dirname, '..', 'service', 'main.js');
    const tmp = path.join(fixture.root, 'tmp');
    const stateDir = path.join(tmp, 'openchamber-modelselect');
    fs.mkdirSync(stateDir, { recursive: true });
    const now = Date.now();
    const dead = deadPid();
    const stale = path.join(stateDir, 'last-project-' + dead + '.json');
    writeJson(stale, { directory: fixture.project, at: now, directories: { [fixture.project]: now } });
    const legacy = path.join(stateDir, 'last-project.json');
    writeJson(legacy, { directory: fixture.project, at: now - 1000, directories: { [fixture.project]: now - 1000 } });

    const child = spawn(process.execPath, [bundle], {
      env: Object.assign({}, process.env, {
        OPENCHAMBER_SERVICE_PORT: '0',
        OPENCHAMBER_SERVICE_TOKEN: 'test-token',
        HOME: fixture.home,
        TMPDIR: tmp,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      await new Promise((resolve, reject) => {
        let buffer = '';
        const timer = setTimeout(() => reject(new Error('service did not start: ' + buffer)), 5000);
        child.stdout.on('data', (chunk) => {
          buffer += String(chunk);
          if (/listening on 127\.0\.0\.1:\d+/.test(buffer)) {
            clearTimeout(timer);
            resolve();
          }
        });
        child.stderr.on('data', (chunk) => { buffer += String(chunk); });
        child.on('exit', (code) => {
          clearTimeout(timer);
          reject(new Error('service exited early (' + code + '): ' + buffer));
        });
      });
      assert.equal(fs.existsSync(stale), false, 'dead-pid state file pruned before hydration');
      assert.equal(fs.existsSync(legacy), true, 'legacy state file preserved');
    } finally {
      child.kill('SIGTERM');
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });
});
