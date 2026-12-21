'use strict';

const crypto = require('node:crypto');
const { sanitizeSessionID } = require('./status');

function hashProposal(yamlText) {
  const text = String(yamlText ?? '');
  return crypto.createHash('sha256').update(Buffer.from(text + '\n', 'utf8')).digest('hex');
}

function buildIssueBody({ ref, draftYaml, sessionID, nowISO }) {
  const yaml = String(draftYaml ?? '');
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
