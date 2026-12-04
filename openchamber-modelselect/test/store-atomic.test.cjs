'use strict';

/**
 * Regression tests for the service's atomic writes (`service/src/store.js`).
 *
 * Two races shipped together:
 *
 * 1. The temp file was named `file.<pid>.tmp` — unique per *process*, not per
 *    write. Two concurrent writers to the same file shared one temp: the first
 *    rename moved it away and the second failed with ENOENT, or their bytes
 *    interleaved and the rename landed a torn document. `writeJsonAtomic` now
 *    gives every write its own `crypto.randomUUID()` suffix.
 * 2. Read-modify-write callers (panel saves, the routing switch, session-map
 *    stamping) read the file, merged their change and wrote it back with no
 *    ordering between them, so the second write silently dropped the first
 *    one's change. `withFileQueue` chains those jobs per file.
 *
 * The service bundle re-exports `store.js` verbatim, so these tests import the
 * source module directly — same code the bundle runs.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let store;
let root;
const realHome = process.env.HOME;

before(async () => {
  store = await import(pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'store.js')).href);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-store-'));
});

after(() => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
  fs.rmSync(root, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('atomic temp files', () => {
  it('gives every concurrent write its own temp name', async () => {
    const file = path.join(root, 'shared.json');
    const writers = [];
    for (let i = 0; i < 32; i += 1) writers.push(store.writeJsonAtomic(file, { i }));
    // Before the fix all 32 shared `<file>.<pid>.tmp`: the first rename took
    // the temp and the rest failed with ENOENT.
    await Promise.all(writers);

    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(typeof parsed.i, 'number', 'the file holds one complete document');
    const leftovers = fs.readdirSync(root).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], 'no temp file is left behind');
  });

  it('creates missing directories before writing', async () => {
    const dir = path.join(root, 'nested', 'deep');
    const file = path.join(dir, 'ok.json');
    await store.writeJsonAtomic(file, { fine: true });
    assert.deepEqual(fs.readdirSync(dir), ['ok.json']);
  });
});

describe('per-file write queue', () => {
  it('serializes read-modify-write so no update is lost', async () => {
    const file = path.join(root, 'counter.json');
    await store.writeJsonAtomic(file, { n: 0 });

    // Each job reads, pauses (so an unqueued run would interleave) and writes.
    // Without the queue all three read `n: 0` and the file ends at 1.
    const bump = () => store.withFileQueue(file, async () => {
      const current = await store.readJsonFile(file);
      await sleep(5);
      await store.writeJsonAtomic(file, { n: current.n + 1 });
    });

    await Promise.all([bump(), bump(), bump()]);
    const after = await store.readJsonFile(file);
    assert.equal(after.n, 3, 'every increment survives');
  });

  it('keeps running after a job fails', async () => {
    const file = path.join(root, 'after-failure.json');
    await store.writeJsonAtomic(file, { n: 1 });

    await assert.rejects(
      store.withFileQueue(file, async () => { throw new Error('boom'); }),
      /boom/
    );

    const value = await store.withFileQueue(file, async () => {
      const current = await store.readJsonFile(file);
      await store.writeJsonAtomic(file, { n: current.n + 1 });
      return current.n + 1;
    });
    assert.equal(value, 2, 'a rejected job does not wedge the queue');
  });

  it('runs jobs for different files independently', async () => {
    const a = path.join(root, 'independent-a.json');
    const b = path.join(root, 'independent-b.json');
    const slow = store.withFileQueue(a, async () => { await sleep(30); await store.writeJsonAtomic(a, { from: 'a' }); });
    const fast = store.withFileQueue(b, async () => { await store.writeJsonAtomic(b, { from: 'b' }); });

    await Promise.all([slow, fast]);
    assert.equal((await store.readJsonFile(b)).from, 'b', 'b does not wait on a');
  });
});

describe('concurrent config saves', () => {
  const entry = '{\n' +
    '  // the user owns this file\n' +
    '  "theme": "dark",\n' +
    '  "plugins": [\n' +
    '    {\n' +
    '      "package": "@dianlight/opencode-modelselect-plugin",\n' +
    '      "options": { "tier": "free" }\n' +
    '    }\n' +
    '  ]\n' +
    '}\n';

  it('lets two option writes to the global config both land', async () => {
    const home = path.join(root, 'home-rmw');
    fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), entry);
    process.env.HOME = home;

    // Each call reads the config, adds one key and rewrites the whole file.
    // Unqueued, both read `{ tier: free }` and the later write drops the
    // earlier key.
    const [tier, announce] = await Promise.all([
      store.setPluginOption('tier', 'go'),
      store.setPluginOption('announce', true)
    ]);

    const file = path.join(home, '.config', 'opencode', 'opencode.jsonc');
    const raw = fs.readFileSync(file, 'utf8');
    assert.match(raw, /"tier": "go"/, 'the first write survives');
    assert.match(raw, /"announce": true/, 'the second write survives');
    assert.match(raw, /\/\/ the user owns this file/, 'comments still survive');
    assert.equal(tier.tier, 'go');
    assert.equal(announce.announce, true);
  });
});
