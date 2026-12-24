'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ACTION = path.join(__dirname, '..', 'src', 'index.js');
const FIXTURE = { 'task-types': { 'pr-review': { go: 'opencode-go/model-a', free: 'opencode/model-b-free' } } };

function runSync(inputs, { workspace = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-'));
  const outPath = path.join(dir, 'out.txt');
  const env = { ...process.env, GITHUB_OUTPUT: outPath };
  if (workspace) env.GITHUB_WORKSPACE = workspace;
  else delete env.GITHUB_WORKSPACE;
  for (const [k, v] of Object.entries(inputs)) {
    env[`INPUT_${k.replace(/ /g, '_').toUpperCase()}`] = v;
  }
  let exit = 0; let stderr = '';
  try { execFileSync('node', [ACTION], { env, stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (err) { exit = err.status ?? 1; stderr = String(err.stderr ?? ''); }
  fs.rmSync(dir, { recursive: true, force: true });
  return { exit, stderr };
}

describe('select-model security', () => {
  it('rejects a disallowed config-url host', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-ws-'));
    const { exit, stderr } = runSync({
      'TASK-TYPE': 'pr-review',
      'CONFIG-URL': 'https://evil.example.com/model-config.json',
      'CONFIG-PATH': 'does/not-exist.json',
    }, { workspace: ws });
    fs.rmSync(ws, { recursive: true, force: true });
    assert.equal(exit, 1);
    assert.match(stderr, /Disallowed host for config-url/);
  });

  it('rejects a path escape outside GITHUB_WORKSPACE', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-ws-'));
    const { exit, stderr } = runSync({
      'TASK-TYPE': 'pr-review',
      'CONFIG-PATH': '../escape.json',
      'CONFIG-URL': '',
    }, { workspace: ws });
    fs.rmSync(ws, { recursive: true, force: true });
    assert.equal(exit, 1);
    assert.match(stderr, /must be within GITHUB_WORKSPACE/);
  });

  it('rejects an absolute path outside GITHUB_WORKSPACE', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-ws-'));
    const { exit, stderr } = runSync({
      'TASK-TYPE': 'pr-review',
      'CONFIG-PATH': '/etc/hostname',
      'CONFIG-URL': '',
    }, { workspace: ws });
    fs.rmSync(ws, { recursive: true, force: true });
    assert.equal(exit, 1);
    assert.match(stderr, /must be within GITHUB_WORKSPACE/);
  });

  it('does not send the token to an unapproved usage host', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-ws-'));
    const { exit, stderr } = runSync({
      'TASK-TYPE': 'pr-review',
      'TIER': 'auto',
      'OPENCODE-TOKEN': 'secret-token',
      'USAGE-URL': 'https://evil.example.com/usage',
      'PROBE-URL': 'https://opencode.ai/zen/v1/chat/completions',
      'CONFIG-PATH': 'does/not-exist.json',
      'CONFIG-URL': '',
    }, { workspace: ws });
    fs.rmSync(ws, { recursive: true, force: true });
    assert.equal(exit, 1);
    assert.match(stderr, /Disallowed host for usage-url/);
  });

  it('still works with a loopback config fixture', async () => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(FIXTURE));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/model-config.json`;
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'select-sec-ws-'));
    const outPath = path.join(ws, 'out.txt');
    const env = { ...process.env, GITHUB_OUTPUT: outPath, GITHUB_WORKSPACE: ws,
      'INPUT_TASK-TYPE': 'pr-review', 'INPUT_TIER': 'free',
      'INPUT_CONFIG-URL': url, 'INPUT_CONFIG-PATH': 'does/not-exist.json' };
    const result = await new Promise((resolve) => {
      require('node:child_process').execFile('node', [ACTION], { env }, (err, _stdout, stderr) => {
        resolve({ exit: err ? (err.code ?? 1) : 0, stderr: String(stderr ?? '') });
      });
    });
    server.close();
    fs.rmSync(ws, { recursive: true, force: true });
    assert.equal(result.exit, 0, result.stderr);
  });
});
