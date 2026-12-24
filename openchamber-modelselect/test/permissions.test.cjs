'use strict';

/**
 * Unit tests for the deny-by-default permission gate (`service/src/permissions.js`).
 * The clock, warning sink and audit writer are injected so TTL expiry, one-time
 * warnings and redaction are deterministic.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SRC = pathToFileURL(path.join(__dirname, '..', 'service', 'src', 'permissions.js')).href;

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modelselect-perm-'));
}

function setup(options = {}) {
  let at = options.start || 1_730_000_000_000;
  const warnings = [];
  const gateOptions = Object.assign({
    now: () => at,
    warn: (msg) => warnings.push(msg),
  }, options.gate || {});
  if (options.appendAudit) gateOptions.appendAudit = options.appendAudit;
  // Keep the injected clock working even when the caller overrides `now`.
  if (!gateOptions.now || gateOptions.now === Date.now) gateOptions.now = () => at;
  return {
    gate: options.create ? options.create(gateOptions) : null,
    warnings,
    advance(ms) { at += ms; },
    at: () => at,
  };
}

describe('permission gate: allow / deny', () => {
  it('denies every kind by default once an allowlist is configured', async () => {
    const { createPermissionGate, parsePermissionConfig } = await import(SRC);
    const { gate, warnings } = setup({
      create: createPermissionGate,
      gate: { appendAudit: async () => {} },
    });
    const config = { sessionPermissionAllowlist: ['read'], safeKinds: false };
    assert.equal(parsePermissionConfig(config).legacy, false);

    const denied = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'perm_1',
      kind: 'bash', config,
    });
    assert.equal(denied.allow, false);
    assert.equal(denied.decision, 'deny');
    assert.equal(denied.reason, 'default-deny');
    assert.equal(denied.kind, 'bash');
    assert.equal(warnings.length, 0, 'no legacy warning once configured');

    const allowed = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'perm_2',
      kind: 'read', config,
    });
    assert.equal(allowed.allow, true);
    assert.equal(allowed.reason, 'allowlist');
    assert.equal(allowed.rule, 'read');
  });

  it('honors glob and session-scoped allowlist entries and safeKinds', async () => {
    const { createPermissionGate, BUILTIN_SAFE_KINDS } = await import(SRC);
    const { gate } = setup({
      create: createPermissionGate,
      gate: { appendAudit: async () => {} },
    });
    const config = {
      sessionPermissionAllowlist: ['git:*', { session: 'ses_one', kind: 'bash' }],
      safeKinds: true,
    };
    assert.ok(BUILTIN_SAFE_KINDS.includes('read'));

    const read = await gate.decide({
      directory: '/project', sessionId: 'ses_two', requestId: 'p1', kind: 'READ', config,
    });
    assert.equal(read.reason, 'safe-kind');

    const git = await gate.decide({
      directory: '/project', sessionId: 'ses_two', requestId: 'p2', kind: 'git:status', config,
    });
    assert.equal(git.allow, true);
    assert.equal(git.reason, 'allowlist');

    const scoped = await gate.decide({
      directory: '/project', sessionId: 'ses_one', requestId: 'p3', kind: 'bash', config,
    });
    assert.equal(scoped.allow, true);

    const otherSession = await gate.decide({
      directory: '/project', sessionId: 'ses_two', requestId: 'p4', kind: 'bash', config,
    });
    assert.equal(otherSession.allow, false);
  });
});

describe('permission gate: TTL grants and lifecycle cleanup', () => {
  it('expires an in-memory per-session/per-kind grant after ttl using the injected clock', async () => {
    const { createPermissionGate } = await import(SRC);
    const { gate, advance } = setup({
      create: createPermissionGate,
      gate: { appendAudit: async () => {} },
    });
    const config = { sessionPermissionAllowlist: ['bash'], ttl: 1000 };

    const first = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'p1', kind: 'bash', config,
    });
    assert.equal(first.reason, 'allowlist');

    // Tighten the config: the session's grant still covers `bash` until TTL.
    const tight = { sessionPermissionAllowlist: [], safeKinds: false, ttl: 1000 };
    const within = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'p2', kind: 'bash', config: tight,
    });
    assert.equal(within.allow, true);
    assert.equal(within.reason, 'grant');

    // Another session has no grant.
    const other = await gate.decide({
      directory: '/project', sessionId: 'ses_2', requestId: 'p3', kind: 'bash', config: tight,
    });
    assert.equal(other.allow, false);

    advance(1001);
    const expired = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'p4', kind: 'bash', config: tight,
    });
    assert.equal(expired.allow, false);
    assert.equal(expired.reason, 'default-deny');
    assert.equal(gate.grants.size, 0, 'prune drops expired sessions');
  });

  it('clears a session grants on session-deleted / session-archived', async () => {
    const { createPermissionGate } = await import(SRC);
    const { gate } = setup({
      create: createPermissionGate,
      gate: { appendAudit: async () => {} },
    });
    const allow = { sessionPermissionAllowlist: ['bash'], ttl: 60_000 };
    const deny = { sessionPermissionAllowlist: [], safeKinds: false, ttl: 60_000 };

    for (const sessionId of ['ses_deleted', 'ses_archived']) {
      await gate.decide({ directory: '/project', sessionId, requestId: 'p1', kind: 'bash', config: allow });
      assert.equal(gate.grants.has(sessionId), true);
      assert.equal(gate.clearSession(sessionId), true);
      assert.equal(gate.grants.has(sessionId), false);
      const after = await gate.decide({ directory: '/project', sessionId, requestId: 'p2', kind: 'bash', config: deny });
      assert.equal(after.allow, false, 'no grant survives session cleanup');
    }
  });
});

describe('permission gate: audit log', () => {
  it('writes redacted JSONL for every allow and deny with no body text or raw ids', async () => {
    const { createPermissionGate } = await import(SRC);
    const root = tempDir();
    try {
      const { gate } = setup({ create: createPermissionGate });
      const config = { sessionPermissionAllowlist: ['read'], safeKinds: false };
      await gate.decide({
        directory: root,
        sessionId: 'ses_supersecret_id',
        requestId: 'perm_topsecret',
        kind: 'read',
        config,
      });
      await gate.decide({
        directory: root,
        sessionId: 'ses_supersecret_id',
        requestId: 'perm_topsecret_2',
        kind: 'bash',
        config,
      });
      // Secret-like text anywhere in the decision input must not leak.
      await gate.decide({
        directory: root,
        sessionId: 'ses_1',
        requestId: 'p3',
        kind: 'bash rm -rf /secrets API_KEY=abc123',
        config,
      });

      const file = path.join(root, '.opencode', '.modelselect-cache', 'permission-audit.jsonl');
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(lines.length, 3);
      assert.deepEqual(lines.map((l) => l.decision), ['allow', 'deny', 'deny']);
      assert.deepEqual(lines.map((l) => l.reason), ['allowlist', 'default-deny', 'default-deny']);
      for (const line of lines) {
        const text = JSON.stringify(line);
        assert.ok(!text.includes('supersecret'), 'raw session id is redacted');
        assert.ok(!text.includes('topsecret'), 'raw request id is redacted');
        assert.ok(!text.includes('API_KEY'), 'body/resource text never reaches the audit');
        assert.ok(!text.includes('abc123'), 'secret-looking fragments never reach the audit');
        assert.ok(!text.includes(root), 'directory path never reaches the audit');
        assert.deepEqual(Object.keys(line).sort(),
          ['decision', 'kind', 'reason', 'request', 'session', 'ts', 'v']
            .concat(line.rule ? ['rule'] : []).sort());
      }
      assert.equal(lines[2].kind, 'unknown', 'body text in a kind is redacted');
      assert.equal(lines[0].session, lines[1].session, 'hashed ids still correlate decisions');
      assert.notEqual(lines[0].session, 'ses_supersecret_id');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rotates the audit log to bounded line and byte limits', async () => {
    const { createPermissionGate } = await import(SRC);
    const root = tempDir();
    try {
      const { gate } = setup({ create: createPermissionGate, gate: { maxLines: 3, maxBytes: 400 } });
      const config = { sessionPermissionAllowlist: ['read'], safeKinds: false };
      for (let i = 0; i < 10; i += 1) {
        await gate.decide({
          directory: root, sessionId: 'ses_1', requestId: 'p' + i, kind: 'bash', config,
        });
      }
      const file = path.join(root, '.opencode', '.modelselect-cache', 'permission-audit.jsonl');
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.trim().split('\n');
      assert.ok(lines.length <= 3, 'line cap enforced');
      assert.ok(Buffer.byteLength(text) <= 400, 'byte cap enforced');
      assert.equal(JSON.parse(lines[lines.length - 1]).request.length, 12);
      assert.equal(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp')).length, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('never breaks a decision when the audit append fails', async () => {
    const { createPermissionGate } = await import(SRC);
    const { gate } = setup({
      create: createPermissionGate,
      gate: { appendAudit: async () => { throw new Error('disk full'); } },
    });
    const result = await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'p1',
      kind: 'read', config: { sessionPermissionAllowlist: ['read'] },
    });
    assert.equal(result.allow, true);
  });
});

describe('permission gate: legacy compatibility shim', () => {
  it('allows all with one [modelselect] warning until an allowlist is configured', async () => {
    const { createPermissionGate, LEGACY_WARNING } = await import(SRC);
    const { gate, warnings } = setup({ create: createPermissionGate });
    for (let i = 0; i < 3; i += 1) {
      const result = await gate.decide({
        directory: '/project', sessionId: 'ses_1', requestId: 'p' + i,
        kind: 'bash', config: { sessionAnswers: true },
      });
      assert.equal(result.allow, true);
      assert.equal(result.reason, 'legacy-allow-all');
      assert.equal(result.legacy, true);
    }
    assert.equal(warnings.length, 1, 'warning is emitted once per process');
    assert.match(warnings[0], /^\[modelselect\] warning:/);
    assert.equal(warnings[0], LEGACY_WARNING);
  });

  it('switches immediately to deny-by-default when a config key appears', async () => {
    const { createPermissionGate } = await import(SRC);
    const { gate, warnings } = setup({ create: createPermissionGate });
    await gate.decide({
      directory: '/project', sessionId: 'ses_1', requestId: 'p1',
      kind: 'bash', config: {},
    });
    assert.equal(warnings.length, 1);
    const denied = await gate.decide({
      directory: '/project', sessionId: 'ses_2', requestId: 'p2',
      kind: 'bash', config: { safeKinds: false },
    });
    assert.equal(denied.allow, false);
    assert.equal(warnings.length, 1, 'no second warning');
  });
});
