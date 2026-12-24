'use strict';

/**
 * End-to-end permission allowlisting through the shipped service bundle.
 *
 * Drives `POST /session-events` against a fake host callback listener and
 * checks both what the service answers and what it redacts into the audit log.
 * Run `bun run build` first — this test exercises the shipped bundle.
 */

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { makeFixture, startService } = require('./helpers/service.cjs');

const EVENTS_PATH = '/session-events';
const PERM_CONFIG = '.opencode/modelselect-permissions.json';

function startFakeHost() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { /* ignore */ }
      calls.push(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: { answered: true } }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      calls,
      url: 'http://127.0.0.1:' + server.address().port,
      stop() { server.closeAllConnections(); server.close(); server.unref(); },
    }));
  });
}

function event(type, extra) {
  return Object.assign({
    v: 1,
    requestId: 'req_' + type,
    event: {
      id: 'evt_' + type,
      type,
      at: 1730000000000,
      session: { id: 'ses_perm', parentId: null },
      project: { directory: null },
      linked: [],
    },
  }, extra || {});
}

function permissionEvent(action, requestId, sessionId, directory) {
  return event('permission-asked', {
    event: Object.assign(event('permission-asked').event, {
      project: { directory },
      session: { id: sessionId || 'ses_perm', parentId: null },
      permission: { requestId },
    }),
    content: {
      type: 'permission-asked',
      sessionTitle: null,
      action,
      resources: ['SECRET_RESOURCE_VALUE'],
      message: 'SECRET_MESSAGE_VALUE',
    },
  });
}

const auditLines = (fixture) => {
  const file = path.join(fixture.cache, 'permission-audit.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
};

describe('session permission allowlist', () => {
  let fixture;
  let service;
  let host;

  const sessionCalls = () => host.calls.filter((call) => String(call.method || '').startsWith('sessions.'));

  before(async () => {
    fixture = makeFixture({ extConfig: { sessionAnswers: true } });
    const permConfigPath = path.join(fixture.project, PERM_CONFIG);
    fs.writeFileSync(permConfigPath, JSON.stringify({
      sessionPermissionAllowlist: ['read'],
      safeKinds: false,
      ttl: 60000,
    }, null, 2));
    host = await startFakeHost();
    service = await startService(fixture, { hostCallbackUrl: host.url });
    const res = await service.get('/status', { directory: fixture.project });
    assert.equal(res.status, 200);
  });

  after(() => {
    if (service) service.stop();
    if (host) host.stop();
  });

  beforeEach(() => {
    host.calls.length = 0;
  });

  it('subscribes to the lifecycle events that clear TTL grants', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const events = pkg.openchamber.contributes.sessionEvents.events;
    assert.ok(events.includes('session-deleted'), 'manifest subscribes to session-deleted');
    assert.ok(events.includes('session-archived'), 'manifest subscribes to session-archived');
  });

  it('denies a kind outside the allowlist and records a redacted denial', async () => {
    const res = await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_deny_1', 'ses_perm', fixture.project));
    assert.equal(res.status, 200);
    assert.equal(sessionCalls().length, 0, 'no answerPermission call for a denied kind');
    const lines = auditLines(fixture);
    const last = lines[lines.length - 1];
    assert.equal(last.decision, 'deny');
    assert.equal(last.reason, 'default-deny');
    assert.equal(last.kind, 'bash');
    assert.ok(!JSON.stringify(last).includes('SECRET_'));
  });

  it('allows an allowlisted kind and records the allow', async () => {
    const res = await service.post(EVENTS_PATH, {}, permissionEvent('read', 'perm_allow_1', 'ses_perm', fixture.project));
    assert.equal(res.status, 200);
    assert.equal(sessionCalls().length, 1);
    assert.equal(sessionCalls()[0].method, 'sessions.answerPermission');
    assert.equal(sessionCalls()[0].input.requestId, 'perm_allow_1');
    assert.equal(sessionCalls()[0].input.decision, 'allow');
    const lines = auditLines(fixture);
    const last = lines[lines.length - 1];
    assert.equal(last.decision, 'allow');
    assert.equal(last.reason, 'allowlist');
    assert.equal(last.rule, 'read');
    assert.ok(!JSON.stringify(last).includes('SECRET_'));
  });

  it('clears the session grant on session-deleted before re-deciding', async () => {
    // Allow `bash` in a fresh session, which creates a TTL grant for it.
    fixture.write(path.join(fixture.project, PERM_CONFIG), { sessionPermissionAllowlist: ['bash'], safeKinds: false, ttl: 60000 });
    const first = await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_life_1', 'ses_life', fixture.project));
    assert.equal(first.status, 200);
    assert.equal(sessionCalls().length, 1);

    // Tighten the config; the grant alone would allow the next ask.
    fixture.write(path.join(fixture.project, PERM_CONFIG), { sessionPermissionAllowlist: [], safeKinds: false, ttl: 60000 });
    const beforeDelete = await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_life_2', 'ses_life', fixture.project));
    assert.equal(beforeDelete.status, 200);
    assert.equal(sessionCalls().length, 2, 'grant still covers the session before cleanup');

    // session-deleted removes the grant.
    const deleted = event('session-deleted', {
      event: Object.assign(event('session-deleted').event, {
        project: { directory: fixture.project },
        session: { id: 'ses_life', parentId: null },
      }),
    });
    const delRes = await service.post(EVENTS_PATH, {}, deleted);
    assert.equal(delRes.status, 200);
    assert.equal(sessionCalls().length, 2, 'lifecycle event never answers a permission');

    host.calls.length = 0;
    const afterDelete = await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_life_3', 'ses_life', fixture.project));
    assert.equal(afterDelete.status, 200);
    assert.equal(sessionCalls().length, 0, 'grant is gone after session-deleted');
  });

  it('clears the session grant on session-archived', async () => {
    fixture.write(path.join(fixture.project, PERM_CONFIG), { sessionPermissionAllowlist: ['bash'], safeKinds: false, ttl: 60000 });
    await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_arch_1', 'ses_arch', fixture.project));
    assert.equal(sessionCalls().length, 1);
    fixture.write(path.join(fixture.project, PERM_CONFIG), { sessionPermissionAllowlist: [], safeKinds: false, ttl: 60000 });

    const archived = event('session-archived', {
      event: Object.assign(event('session-archived').event, {
        project: { directory: fixture.project },
        session: { id: 'ses_arch', parentId: null },
      }),
    });
    assert.equal((await service.post(EVENTS_PATH, {}, archived)).status, 200);
    host.calls.length = 0;
    await service.post(EVENTS_PATH, {}, permissionEvent('bash', 'perm_arch_2', 'ses_arch', fixture.project));
    assert.equal(sessionCalls().length, 0, 'grant is gone after session-archived');
  });
});

describe('legacy allow-all shim in the service', () => {
  let fixture;
  let service;
  let host;

  before(async () => {
    fixture = makeFixture({ extConfig: { sessionAnswers: true } });
    host = await startFakeHost();
    service = await startService(fixture, { hostCallbackUrl: host.url });
    assert.equal((await service.get('/status', { directory: fixture.project })).status, 200);
  });

  after(() => {
    if (service) service.stop();
    if (host) host.stop();
  });

  it('keeps allowing permissions with one warning when no allowlist is configured', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await service.post(EVENTS_PATH, {},
        permissionEvent('bash', 'perm_legacy_' + i, 'ses_legacy', fixture.project));
      assert.equal(res.status, 200);
    }
    const calls = host.calls.filter((call) => call.method === 'sessions.answerPermission');
    assert.equal(calls.length, 3);
    const matches = service.stderr.match(/^\[modelselect\] warning:.*$/gm) || [];
    assert.equal(matches.length, 1, 'the legacy warning is emitted once per service process');
    const lines = auditLines(fixture);
    assert.equal(lines.length, 3);
    assert.ok(lines.every((line) => line.reason === 'legacy-allow-all' && line.legacy === true));
  });
});
