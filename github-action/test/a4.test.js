'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const ACTION = path.join(ROOT, 'src', 'index.js');

function runAsync(inputs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-a4-'));
  const outPath = path.join(dir, 'out.txt');
  const env = { ...process.env, GITHUB_OUTPUT: outPath };
  delete env.GITHUB_WORKSPACE;
  env.GITHUB_WORKSPACE = dir;
  if (inputs['CONFIG-PATH'] === undefined && inputs['config-path'] === undefined) {
    inputs = { 'CONFIG-PATH': 'does/not-exist.json', ...inputs };
  }
  for (const [k, v] of Object.entries(inputs)) {
    env[`INPUT_${k.replace(/ /g, '_').toUpperCase()}`] = v;
  }
  return new Promise((resolve) => {
    execFile('node', [ACTION], { env }, (err, stdout, stderr) => {
      fs.rmSync(dir, { recursive: true, force: true });
      resolve({ exit: err ? (err.code ?? 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

function startServer(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

describe('select-model A4 fetchRemoteConfig annotations', () => {
  it('emits a notice on 404', async () => {
    const srv = await startServer((req, res) => { res.writeHead(404); res.end('nope'); });
    const r = await runAsync({ 'TASK-TYPE': 'pr-review', 'CONFIG-URL': srv.url + '/cfg.json' });
    srv.server.close();
    assert.match(r.stdout, /::notice::/);
    assert.match(r.stdout, /HTTP 404/);
  });

  it('emits a warning on 500', async () => {
    const srv = await startServer((req, res) => { res.writeHead(500); res.end('boom'); });
    const r = await runAsync({ 'TASK-TYPE': 'pr-review', 'CONFIG-URL': srv.url + '/cfg.json' });
    srv.server.close();
    assert.match(r.stdout, /::warning::/);
    assert.match(r.stdout, /HTTP 500/);
  });
});

describe('select-model A4 poll iteration cap', () => {
  it('stops after MAX_AUTO_POLL_ITERATIONS', async () => {
    const usage = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rollingUsage: { status: 'ok', usagePercent: 100, resetInSec: 100 },
        weeklyUsage: { status: 'ok', usagePercent: 100, resetInSec: 100 },
        monthlyUsage: { status: 'ok', usagePercent: 100, resetInSec: 100 } }));
    });
    const probe = await startServer((req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'rate limited' } }));
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-a4cfg-'));
    const cfgFile = path.join(dir, 'model-config.json');
    fs.writeFileSync(cfgFile, JSON.stringify({ 'task-types': { 'pr-review': { go: 'opencode-go/model-a', free: 'opencode/model-b-free' } } }));
    const outPath = path.join(dir, 'out.txt');
    const env = { ...process.env, GITHUB_OUTPUT: outPath };
    env.GITHUB_WORKSPACE = dir;
    env['INPUT_TASK-TYPE'] = 'pr-review';
    env['INPUT_TIER'] = 'auto';
    env['INPUT_OPENCODE-TOKEN'] = 'test-token';
    env['INPUT_USAGE-URL'] = usage.url;
    env['INPUT_PROBE-URL'] = probe.url;
    env['INPUT_CONFIG-PATH'] = cfgFile;
    env['INPUT_CONFIG-URL'] = '';
    env['INPUT_MAX-WAIT-SECONDS'] = '10';
    env['INPUT_POLL-INTERVAL-SECONDS'] = '0.001';
    const r = await new Promise((resolve) => {
      execFile('node', [ACTION], { env }, (err, stdout, stderr) => {
        resolve({ exit: err ? (err.code ?? 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      });
    });
    usage.server.close();
    probe.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    assert.notEqual(r.exit, 0);
    assert.match(r.stdout, /poll iteration cap/);
  });
});
