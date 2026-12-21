'use strict';

const crypto = require('node:crypto');
const { sanitizeSessionID } = require('./status');

function normalizeYaml(yamlText) {
  return String(yamlText ?? '').replace(/\n*$/, '\n');
}

function hashProposal(yamlText) {
  const text = normalizeYaml(yamlText);
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function buildIssueBody({ ref, draftYaml, sessionID, nowISO }) {
  const yaml = normalizeYaml(draftYaml);
  const hash = hashProposal(yaml);
  const sanitized = sanitizeSessionID(sessionID);
  return [
    '<!-- modelselect-recorder-proposal:v1 -->',
    'Ref: `' + String(ref) + '`',
    'Recorded: ' + String(nowISO),
    'Session: ' + sanitized,
    'proposal-sha256: ' + hash,
    '',
    '```yaml',
    yaml + '```',
    '',
  ].join('\n');
}

module.exports = { buildIssueBody, hashProposal, sanitizeSessionID };
