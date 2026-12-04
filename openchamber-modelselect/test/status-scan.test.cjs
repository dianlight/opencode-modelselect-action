'use strict';

/**
 * Status scan cache + stale session-file prune (`service/src/store.js`).
 *
 * The host polls GET /status every 2s and each poll used to read+stat every
 * `status-*.json` twice (view + session-map touch). `listStatuses` now shares
 * one scan per directory for a short bound, and a file written at any moment
 * is visible again once the bound expires (fresh-file behavior — the bound is
 * shorter than the poll interval). The maintenance pass drops session files
 * older than 30 days so the cache dir cannot grow forever.
 *
 * The service bundle re-exports `store.js` verbatim, so these tests import
 * the source module directly — same code the bundle runs.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let store;
let root;

before(async () => {
  store = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'store.js')).href);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-status-'));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function writeStatus(dir, sessionID, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `status-${sessionID}.json`), JSON.stringify({ sessionID, ...data }));
}

const ids = (entries) => entries.map((e) => e.sessionID).sort();

describe('listStatuses scan cache', () => {
  it('shares one scan within the bound and serves fresh files after it', async () => {
    const dir = path.join(root, 'cache-a');
    writeStatus(dir, 'ses_one', { updatedAt: Date.now() });

    const first = await store.listStatuses(dir);
    assert.deepEqual(ids(first), ['ses_one']);

    // Written after the scan: still served from the in-bound scan…
    writeStatus(dir, 'ses_two', { updatedAt: Date.now() });
    const second = await store.listStatuses(dir);
    assert.deepEqual(ids(second), ['ses_one'], 'within the bound the scan is shared');

    // …but never beyond it: a fresh file appears once the bound expires.
    await new Promise((r) => setTimeout(r, 1050));
    const third = await store.listStatuses(dir);
    assert.deepEqual(ids(third), ['ses_one', 'ses_two'], 'fresh-file behavior after the bound');
  });

  it('concurrent callers join the same in-flight scan', async () => {
    const dir = path.join(root, 'cache-b');
    writeStatus(dir, 'ses_sync', { updatedAt: Date.now() });
    const [a, b] = await Promise.all([store.listStatuses(dir), store.listStatuses(dir)]);
    assert.deepEqual(ids(a), ['ses_sync']);
    assert.deepEqual(ids(b), ['ses_sync']);
  });
});

describe('pruneStaleSessionFiles', () => {
  it('drops dead status/delivery files and keeps fresh ones', async () => {
    const dir = path.join(root, 'cache-c');
    const dead = { updatedAt: Date.now() - 40 * 24 * 60 * 60 * 1000 };
    writeStatus(dir, 'ses_dead', dead);
    fs.writeFileSync(
      path.join(dir, 'delivery-ses_dead.json'),
      JSON.stringify({ sessionID: 'ses_dead', ...dead }),
    );
    writeStatus(dir, 'ses_live', { updatedAt: Date.now() });

    // No updatedAt inside: the file's own mtime decides.
    writeStatus(dir, 'ses_untimed', {});
    const oldMtime = (Date.now() - 40 * 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(path.join(dir, 'status-ses_untimed.json'), oldMtime, oldMtime);

    const removed = await store.pruneStaleSessionFiles(dir);
    assert.equal(removed, 3);
    assert.equal(fs.existsSync(path.join(dir, 'status-ses_dead.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'delivery-ses_dead.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'status-ses_untimed.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'status-ses_live.json')), true);
  });

  it('returns 0 for a missing cache dir', async () => {
    assert.equal(await store.pruneStaleSessionFiles(path.join(root, 'does-not-exist')), 0);
  });
});
