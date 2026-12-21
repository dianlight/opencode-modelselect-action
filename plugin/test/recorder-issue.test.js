'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { buildIssueBody, hashProposal } = require('../src/shared/recorder-issue');
const { formatDraftYaml } = require('../src/shared/recorder-ledger');

const draft = {
  ref: 'zen/foo',
  provisional: true,
  sampleSize: 2,
  confidence: 'low',
  fields: { coding: 50, instruction_following: 80, overall: 60, reasoning: 40, vision: 5 },
  notes: ['sample size: 2'],
};

test('hashProposal normalizes trailing newlines to exactly one', () => {
  const yaml = formatDraftYaml(draft);
  const normalized = String(yaml).replace(/\n*$/, '\n');
  const expected = crypto.createHash('sha256').update(Buffer.from(normalized, 'utf8')).digest('hex');
  assert.equal(hashProposal(yaml), expected);
  assert.equal(hashProposal(yaml).length, 64);
});

test('buildIssueBody contains marker', () => {
  const yaml = formatDraftYaml(draft);
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
  assert.ok(body.includes('<!-- modelselect-recorder-proposal:v1 -->'));
});

test('buildIssueBody hash matches', () => {
  const yaml = formatDraftYaml(draft);
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
  assert.ok(body.includes('proposal-sha256: ' + hashProposal(yaml)));
});

test('fenced yaml exact', () => {
  const yaml = formatDraftYaml(draft);
  const normalized = String(yaml).replace(/\n*$/, '\n');
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
  const fence = '```yaml\n' + normalized + '```';
  assert.ok(body.includes(fence));
});

test('trailing newline variants yield same hash and body block', () => {
  const base = formatDraftYaml(draft).replace(/\n*$/, '');
  for (const trailing of ['', '\n', '\n\n\n']) {
    const yaml = base + trailing;
    const normalized = base + '\n';
    const expectedHash = crypto.createHash('sha256').update(Buffer.from(normalized, 'utf8')).digest('hex');
    assert.equal(hashProposal(yaml), expectedHash);
    const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
    assert.ok(body.includes('proposal-sha256: ' + expectedHash));
    assert.ok(body.includes('```yaml\n' + normalized + '```'));
  }
});

test('sanitizes session id', () => {
  const yaml = formatDraftYaml(draft);
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'a b/c', nowISO: '2026-01-01T00:00:00.000Z' });
  assert.ok(body.includes('Session: a_b_c'));
});

test('ref and recorded present', () => {
  const yaml = formatDraftYaml(draft);
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
  assert.ok(body.includes('Ref: `zen/foo`'));
  assert.ok(body.includes('Recorded: 2026-01-01T00:00:00.000Z'));
});