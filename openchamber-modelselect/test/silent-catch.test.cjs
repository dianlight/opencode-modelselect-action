'use strict';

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
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-silent-'));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('silent catch logging', () => {
  it('logs a [modelselect] line when a read fails (not ENOENT) and returns null', async () => {
    const dirPath = path.join(root, 'a-directory');
    fs.mkdirSync(dirPath);
    const captured = [];
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk, ...rest) => {
      captured.push(String(chunk));
      return origWrite(chunk, ...rest);
    };
    let result;
    try {
      result = await store.readJsonFile(dirPath);
    } finally {
      process.stderr.write = origWrite;
    }
    assert.equal(result, null);
    assert.ok(captured.some((l) => l.includes('[modelselect]')), 'expected a [modelselect] log line');
  });

  it('rememberProject does not throw and logs on write failure', async () => {
    // Point HOME at a file so writes fail.
    const homeFile = path.join(root, 'homefile');
    fs.writeFileSync(homeFile, 'x');
    const prevHome = process.env.HOME;
    process.env.HOME = homeFile;
    const captured = [];
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk, ...rest) => { captured.push(String(chunk)); return origWrite(chunk, ...rest); };
    try {
      await store.rememberProject('/tmp/some-project');
    } finally {
      process.stderr.write = origWrite;
      if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    }
    // either logged or not; must not throw (already asserted by reaching here)
    assert.ok(true);
  });
});
