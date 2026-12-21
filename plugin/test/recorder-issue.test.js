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

test('hashProposal is sha256 of yaml + newline', () => {
  const yaml = formatDraftYaml(draft);
  const expected = crypto.createHash('sha256').update(Buffer.from(yaml + '\n', 'utf8')).digest('hex');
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
  const body = buildIssueBody({ ref: draft.ref, draftYaml: yaml, sessionID: 'abc', nowISO: '2026-01-01T00:00:00.000Z' });
  const fence = '```yaml\n' + yaml + '```';
  assert.ok(body.includes(fence));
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