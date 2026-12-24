'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mod = require('../src/index.js');

function withMocks(fn) {
  const origExec = childProcess.execFileSync;
  const origExists = fs.existsSync;
  const origRead = fs.readFileSync;
  const origUnlink = fs.unlinkSync;
  const origExit = process.exit;
  const origError = console.error;
  const state = { unlinked: [], errors: [] };
  childProcess.execFileSync = (prog, args, opts) => {
    if (state.execImpl) return state.execImpl(prog, args, opts);
    return undefined;
  };
  fs.existsSync = (p) => {
    if (state.existsImpl) return state.existsImpl(p);
    return true;
  };
  fs.readFileSync = (p, enc) => {
    if (state.readImpl) return state.readImpl(p, enc);
    return '';
  };
  fs.unlinkSync = (p) => {
    state.unlinked.push(p);
    if (state.unlinkImpl) return state.unlinkImpl(p);
  };
  process.exit = (code) => {
    throw new Error(`EXIT:${code}`);
  };
  console.error = (...args) => {
    state.errors.push(args.join(' '));
  };
  try {
    fn(state);
  } finally {
    childProcess.execFileSync = origExec;
    fs.existsSync = origExists;
    fs.readFileSync = origRead;
    fs.unlinkSync = origUnlink;
    process.exit = origExit;
    console.error = origError;
  }
}

describe('preselectModel timeout and cleanup', () => {
  it('cleans up outPath on exec failure', () => {
    withMocks((state) => {
      state.execImpl = () => { throw Object.assign(new Error('boom'), { code: 'ENOENT' }); };
      state.existsImpl = (p) => !String(p).endsWith('.out');
      let thrown;
      try { mod.preselectModel(); } catch (e) { thrown = e; }
      assert.ok(thrown && /EXIT:1/.test(thrown.message));
      assert.ok(state.unlinked.length >= 1, 'unlink should be called');
      assert.ok(state.unlinked.some((p) => String(p).endsWith('.out')));
      assert.ok(state.errors.some((m) => /select-model preselection failed/.test(m)));
    });
  });

  it('reports a clear timeout error on ETIMEDOUT', () => {
    withMocks((state) => {
      state.execImpl = () => { throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }); };
      state.existsImpl = (p) => !String(p).endsWith('.out');
      let thrown;
      try { mod.preselectModel(); } catch (e) { thrown = e; }
      assert.ok(thrown && /EXIT:1/.test(thrown.message));
      assert.ok(state.errors.some((m) => /timed out/.test(m)));
    });
  });

  it('cleans up outPath on success and returns parsed model', () => {
    withMocks((state) => {
      state.execImpl = () => undefined;
      state.existsImpl = (p) => true;
      state.readImpl = () => 'model=test-model\nmodel-chain=["test-model"]\n';
      const result = mod.preselectModel();
      assert.deepEqual(result, { model: 'test-model', chain: ['test-model'] });
      assert.ok(state.unlinked.length >= 1);
      assert.ok(state.unlinked.some((p) => String(p).endsWith('.out')));
    });
  });

  it('isExecTimeout detects timeout errors', () => {
    assert.equal(mod.isExecTimeout({ code: 'ETIMEDOUT' }, 1000), true);
    assert.equal(mod.isExecTimeout(new Error('Command timed out'), 1000), true);
    assert.equal(mod.isExecTimeout(new Error('boom'), 1000), false);
    assert.equal(mod.isExecTimeout(null, 1000), false);
  });

  it('isExecTimeout detects Node execFileSync killed/signal timeout shape', () => {
    const nodeTimeoutErr = { killed: true, signal: 'SIGTERM', code: null, status: null };
    assert.equal(mod.isExecTimeout(nodeTimeoutErr, 1000), true);
    assert.equal(mod.isExecTimeout({ killed: true, signal: null }, 1000), true);
    assert.equal(mod.isExecTimeout({ killed: false, signal: 'SIGKILL' }, 1000), true);
  });
});

describe('opencodeMajorVersion timeout', () => {
  it('returns null when version check throws', () => {
    withMocks((state) => {
      state.execImpl = () => { throw new Error('timeout'); };
      state.existsImpl = () => true;
      const v = mod.opencodeMajorVersion('/fake/opencode');
      assert.equal(v, null);
    });
  });
});