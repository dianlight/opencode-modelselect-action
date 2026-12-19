'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeDecisionHintOptions,
  isDecisionHintCapable,
  parseDecisionHintAnswer,
  runDecisionHint,
} = require('../src/shared/decision-hint');

describe('decision hint options', () => {
  it('defaults off', () => {
    const o = normalizeDecisionHintOptions({});
    assert.equal(o.decisionHint, false);
  });
  it('capability requires flag and version', () => {
    assert.equal(isDecisionHintCapable({ decisionHint: false, opencodeVersion: '2.4.6' }), false);
    assert.equal(isDecisionHintCapable({ decisionHint: true }), false);
    assert.equal(isDecisionHintCapable({ decisionHint: true, opencodeVersion: '2.4.5' }), false);
    assert.equal(isDecisionHintCapable({ decisionHint: true, opencodeVersion: '2.4.6' }), true);
    assert.equal(isDecisionHintCapable({ decisionHint: true, capabilityDecisionClassify: true }), true);
  });
});

describe('parseDecisionHintAnswer', () => {
  const known = ['code', 'docs', 'debug'];
  it('accepts known id', () => {
    assert.equal(parseDecisionHintAnswer({ taskType: 'Docs' }, known), 'docs');
  });
  it('rejects unknown', () => {
    assert.equal(parseDecisionHintAnswer({ taskType: 'foo' }, known), null);
  });
  it('rejects malformed', () => {
    assert.equal(parseDecisionHintAnswer('nope', known), null);
    assert.equal(parseDecisionHintAnswer(null, known), null);
    assert.equal(parseDecisionHintAnswer({}, known), null);
  });
  it('handles answers shape', () => {
    assert.equal(parseDecisionHintAnswer({ answers: { task: { choice: 'code' } } }, known), 'code');
  });
});

describe('runDecisionHint', () => {
  it('unavailable when flag off', async () => {
    const r = await runDecisionHint({ prompt: 'x', knownTaskTypes: ['code'], opts: { decisionHint: false }, invoke: async () => ({ taskType: 'code' }) });
    assert.equal(r.source, 'unavailable');
    assert.equal(r.taskType, null);
  });
  it('valid hint', async () => {
    const r = await runDecisionHint({ prompt: 'x', knownTaskTypes: ['code'], opts: { decisionHint: true, capabilityDecisionClassify: true }, invoke: async () => ({ taskType: 'code' }) });
    assert.equal(r.source, 'decision-classifier');
    assert.equal(r.taskType, 'code');
  });
  it('invalid label', async () => {
    const r = await runDecisionHint({ prompt: 'x', knownTaskTypes: ['code'], opts: { decisionHint: true, capabilityDecisionClassify: true }, invoke: async () => ({ taskType: 'nope' }) });
    assert.equal(r.source, 'invalid');
  });
  it('timeout', async () => {
    const r = await runDecisionHint({ prompt: 'x', knownTaskTypes: ['code'], opts: { decisionHint: true, capabilityDecisionClassify: true, decisionHintTimeoutMs: 10 }, invoke: () => new Promise((res) => setTimeout(() => res({ taskType: 'code' }), 50)) });
    assert.equal(r.source, 'timeout');
  });
});
