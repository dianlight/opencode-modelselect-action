'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mod = require('../src/shared/recorder-ledger');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ledger-'));

describe('recorder-ledger', () => {
  it('ledgerPath returns absolute path', () => {
    const p = mod.ledgerPath('/tmp/c', 's1');
    assert.equal(p, '/tmp/c/recorder-s1.json');
  });

  it('startLedger creates ledger', () => {
    const dir = temp();
    const l = mod.startLedger(dir, 's', 'ref/x');
    assert.equal(l.ref, 'ref/x');
    assert.deepEqual(l.events, []);
    assert.equal(mod.readLedger(dir, 's').ref, 'ref/x');
  });

  it('appendEvent creates ledger if missing and ensures at', () => {
    const dir = temp();
    const ev = { status: 200 };
    const l = mod.appendEvent(dir, 's', ev);
    assert.equal(l.events.length, 1);
    assert.ok(l.events[0].at);
    assert.equal(ev.at, undefined); // original not mutated? we clone
  });

  it('appendEvent preserves provided at', () => {
    const dir = temp();
    mod.appendEvent(dir, 's', { status: 200, at: 123 });
    assert.equal(mod.readLedger(dir, 's').events[0].at, 123);
  });

  it('appendEvent caps at 200 dropping oldest', () => {
    const dir = temp();
    mod.startLedger(dir, 's', 'r');
    for (let i = 0; i < 205; i++) mod.appendEvent(dir, 's', { i });
    const l = mod.readLedger(dir, 's');
    assert.equal(l.events.length, 200);
    assert.equal(l.events[0].i, 5);
  });

  it('clearLedger deletes file', () => {
    const dir = temp();
    mod.startLedger(dir, 's', 'r');
    mod.clearLedger(dir, 's');
    assert.equal(mod.readLedger(dir, 's'), null);
  });

  it('readLedger returns null for missing', () => {
    const dir = temp();
    assert.equal(mod.readLedger(dir, 'nope'), null);
  });

  it('computeDraft empty', () => {
    const d = mod.computeDraft({ ref: 'r', events: [] });
    assert.equal(d.sampleSize, 0);
    assert.equal(d.confidence, 'low');
    assert.equal(d.fields.coding, 40);
    assert.equal(d.fields.vision, 5);
    assert.equal(d.fields.overall, 40);
    assert.ok(d.notes.some((n) => n.includes('PROVISIONAL')));
  });

  it('computeDraft populated', () => {
    const events = [
      { status: 200, resolvedTaskType: 'coding', media: ['image/png'], latencyMs: 1000 },
      { status: 200, resolvedTaskType: 'reasoning', latencyMs: 1000 },
      { status: 500, failureKind: 'err', resolvedTaskType: 'coding' },
    ];
    const d = mod.computeDraft({ ref: 'r', events });
    assert.equal(d.sampleSize, 3);
    assert.equal(d.confidence, 'low');
    assert.equal(d.fields.vision, 60);
    assert.ok(d.fields.coding >= 0 && d.fields.coding <= 100);
    assert.ok(d.fields.reasoning >= 0);
  });

  it('computeDraft confidence levels', () => {
    const evs = Array.from({ length: 25 }, () => ({ status: 200 }));
    const d = mod.computeDraft({ ref: 'r', events: evs });
    assert.equal(d.confidence, 'high');
  });

  it('formatDraftYaml contains key fields and provisional header', () => {
    const d = mod.computeDraft({ ref: 'm/x', events: [] });
    const y = mod.formatDraftYaml(d);
    assert.match(y, /PROVISIONAL/);
    assert.match(y, /model_scores:/);
    assert.match(y, /m\/x:/);
    assert.match(y, /coding:/);
    assert.match(y, /requires secondary-source verification/);
  });

  it('formatDraftYaml preserves notes as comment block', () => {
    const d = { ref: 'm/x', sampleSize: 0, confidence: 'low', fields: { coding: 40, instruction_following: 40, overall: 40, reasoning: 40, vision: 40 }, notes: ['hello note', 'second'] };
    const y = mod.formatDraftYaml(d);
    assert.match(y, /# note: hello note/);
    assert.match(y, /# note: second/);
  });

  it('writeDraft writes file', () => {
    const dir = temp();
    const d = mod.computeDraft({ ref: 'r', events: [] });
    const p = mod.writeDraft(dir, 's', d);
    assert.ok(fs.existsSync(p));
    const content = fs.readFileSync(p, 'utf8');
    assert.match(content, /PROVISIONAL/);
  });

  it('falsy cacheDir guards', () => {
    assert.equal(mod.startLedger(null, 's', 'r').ref, 'r');
    assert.equal(mod.appendEvent(null, 's', { status: 200 }), null);
    mod.clearLedger(null, 's'); // no throw
    const p = mod.writeDraft(null, 's', mod.computeDraft({ ref: 'r', events: [] }));
    assert.ok(typeof p === 'string');
    assert.equal(mod.readLedger(null, 's'), null);
  });

  it('sanitizes sessionID for traversal', () => {
    const dir = temp();
    const evil = '../evil';
    const p = mod.ledgerPath(dir, evil);
    assert.ok(!p.includes('..'));
    mod.startLedger(dir, evil, 'r');
    const expected = path.join(dir, 'recorder-' + '___evil' + '.json');
    assert.ok(fs.existsSync(expected));
  });

  it('all-failed image events yield vision 40', () => {
    const events = [
      { status: 500, failureKind: 'err', media: ['image/png'] },
      { status: 500, failureKind: 'err', media: ['image/jpeg'] },
    ];
    const d = mod.computeDraft({ ref: 'r', events });
    assert.equal(d.fields.vision, 40);
  });

  it('appendEvent returns null on corrupt file', () => {
    const dir = temp();
    mod.startLedger(dir, 's', 'r');
    fs.writeFileSync(path.join(dir, 'recorder-s.json'), '{bad', 'utf8');
    assert.equal(mod.appendEvent(dir, 's', { status: 200 }), null);
  });

  it('appendEvent creates fresh on missing file', () => {
    const dir = temp();
    const l = mod.appendEvent(dir, 's', { status: 200 });
    assert.equal(l.events.length, 1);
  });
});
