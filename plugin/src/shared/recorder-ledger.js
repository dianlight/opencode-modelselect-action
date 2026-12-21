'use strict';

const fs = require('node:fs');
const path = require('node:path');

let sanitizeSessionID;
try {
  ({ sanitizeSessionID } = require('./status'));
} catch {
  sanitizeSessionID = null;
}
if (typeof sanitizeSessionID !== 'function') {
  sanitizeSessionID = function (id) {
    const clean = String(id ?? 'default').replace(/[^A-Za-z0-9-_]/g, '_').slice(0, 128);
    return clean || 'default';
  };
}

const CAP = 200;

function ledgerFile(cacheDir, sessionID) {
  return path.join(String(cacheDir), 'recorder-' + sanitizeSessionID(sessionID) + '.json');
}

function proposalFile(cacheDir, sessionID) {
  return path.join(String(cacheDir), 'recorder-proposal-' + sanitizeSessionID(sessionID) + '.yaml');
}

function ledgerPath(cacheDir, sessionID) {
  return ledgerFile(cacheDir, sessionID);
}

function ensureDir(cacheDir) {
  fs.mkdirSync(String(cacheDir), { recursive: true });
}

function readLedger(cacheDir, sessionID) {
  if (!cacheDir) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(ledgerFile(cacheDir, sessionID), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!Array.isArray(raw.events)) raw.events = [];
    return raw;
  } catch {
    return null;
  }
}

function startLedger(cacheDir, sessionID, ref) {
  const ledger = { ref: String(ref), startedAt: Date.now(), events: [] };
  if (!cacheDir) return ledger;
  try {
    ensureDir(cacheDir);
    fs.writeFileSync(ledgerFile(cacheDir, sessionID), JSON.stringify(ledger), 'utf8');
  } catch {}
  return ledger;
}

function appendEvent(cacheDir, sessionID, event) {
  if (!cacheDir) return null;
  const ev = (event && typeof event === 'object') ? Object.assign({}, event) : { value: event };
  if (!('at' in ev) || ev.at == null) ev.at = Date.now();
  const file = ledgerFile(cacheDir, sessionID);
  let ledger;
  if (!fs.existsSync(file)) {
    ledger = { ref: null, startedAt: Date.now(), events: [] };
  } else {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      if (!Array.isArray(raw.events)) raw.events = [];
      ledger = raw;
    } catch {
      return null;
    }
  }
  ledger.events = Array.isArray(ledger.events) ? ledger.events : [];
  ledger.events.push(ev);
  if (ledger.events.length > CAP) {
    ledger.events = ledger.events.slice(ledger.events.length - CAP);
  }
  try {
    ensureDir(cacheDir);
    fs.writeFileSync(file, JSON.stringify(ledger), 'utf8');
  } catch {}
  return ledger;
}

function clearLedger(cacheDir, sessionID) {
  if (!cacheDir) return;
  try { fs.unlinkSync(ledgerFile(cacheDir, sessionID)); } catch {}
}

function isSuccess(e) {
  if (!e || typeof e !== 'object') return true;
  if (e.failureKind) return false;
  const status = e.status;
  if (typeof status === 'number') return status < 400;
  return true;
}

function taskType(e) {
  return String((e && (e.resolvedTaskType || e.taskType || e.task_type)) || '');
}

function hasMediaImage(e) {
  const m = e && e.media;
  if (Array.isArray(m)) return m.some(function (x) { return String(x).includes('image'); });
  if (typeof m === 'string') return m.includes('image');
  return false;
}

function computeDraft(ledger) {
  const events = (ledger && Array.isArray(ledger.events)) ? ledger.events : [];
  const ref = ledger ? ledger.ref : null;
  const sampleSize = events.length;
  const confidence = sampleSize < 5 ? 'low' : (sampleSize < 20 ? 'medium' : 'high');
  const notes = [];
  notes.push('sample size: ' + sampleSize);
  notes.push('confidence: ' + confidence);

  const successCount = events.filter(isSuccess).length;
  const successRate = sampleSize ? successCount / sampleSize : 0;
  const noFailureCount = events.filter(function (e) { return !(e && e.failureKind); }).length;
  const noFailureRate = sampleSize ? noFailureCount / sampleSize : 0;

  let vision;
  const imageEvents = events.filter(hasMediaImage);
  if (imageEvents.length === 0) {
    vision = 5;
    notes.push('vision: no direct evidence (baseline used)');
  } else if (imageEvents.some(isSuccess)) {
    vision = 60;
  } else {
    vision = 40;
  }

  let coding;
  const codingEvents = events.filter(function (e) {
    const t = taskType(e);
    return t.includes('coding') || t.includes('tool-call');
  });
  if (codingEvents.length === 0) {
    coding = 40;
    notes.push('coding: no direct evidence (baseline used)');
  } else {
    const sr = codingEvents.filter(isSuccess).length / codingEvents.length;
    coding = Math.max(0, Math.min(100, Math.round(sr * 100)));
  }

  let reasoning;
  const reasoningEvents = events.filter(function (e) {
    const t = taskType(e);
    return t.includes('reasoning') || t.includes('plan');
  });
  if (reasoningEvents.length === 0) {
    reasoning = 40;
    notes.push('reasoning: no direct evidence (baseline used)');
  } else {
    const sr = reasoningEvents.filter(isSuccess).length / reasoningEvents.length;
    reasoning = Math.max(0, Math.min(100, Math.round(sr * 100)));
  }

  let instruction_following;
  if (sampleSize === 0) {
    instruction_following = 40;
    notes.push('instruction_following: no direct evidence (baseline used)');
  } else {
    const ok = events.filter(function (e) { return !(e && (e.retry || e.failover || e.retried || e.failovered)); }).length;
    instruction_following = Math.max(0, Math.min(100, Math.round((ok / sampleSize) * 100)));
  }

  let overall;
  if (sampleSize === 0) {
    overall = 40;
    notes.push('overall: no direct evidence (baseline used)');
  } else {
    const latencies = events.map(function (e) { return Number(e && e.latencyMs != null ? e.latencyMs : (e && e.latency)); }).filter(function (n) { return Number.isFinite(n); });
    let avgLatencyScore = 50;
    if (latencies.length) {
      const avg = latencies.reduce(function (a, b) { return a + b; }, 0) / latencies.length;
      if (avg < 2000) avgLatencyScore = 100;
      else if (avg < 5000) avgLatencyScore = 50;
      else avgLatencyScore = 20;
    }
    const val = 0.4 * successRate * 100 + 0.3 * avgLatencyScore + 0.3 * noFailureRate * 100;
    overall = Math.max(0, Math.min(100, Math.round(val)));
  }

  if (sampleSize === 0) {
    notes.push('baseline 40 for empty evidence');
  }
  notes.push('PROVISIONAL - verify with secondary sources before applying');

  const fields = {
    coding: Math.max(0, Math.min(100, Math.round(coding))),
    instruction_following: Math.max(0, Math.min(100, Math.round(instruction_following))),
    overall: Math.max(0, Math.min(100, Math.round(overall))),
    reasoning: Math.max(0, Math.min(100, Math.round(reasoning))),
    vision: Math.max(0, Math.min(100, Math.round(vision))),
  };

  return {
    ref: ref,
    provisional: true,
    sampleSize: sampleSize,
    confidence: confidence,
    fields: fields,
    notes: notes,
  };
}

function formatDraftYaml(draft) {
  const d = draft || {};
  const fields = d.fields || {};
  const lines = [];
  lines.push('# PROVISIONAL score draft - generated by recorder');
  lines.push('# formula: heuristic over observed events (success rate, latency, failure rate)');
  lines.push('# sample size: ' + d.sampleSize);
  lines.push('# confidence: ' + d.confidence);
  const draftNotes = Array.isArray(d.notes) ? d.notes : (d.notes != null ? [d.notes] : []);
  for (var ni = 0; ni < draftNotes.length; ni++) {
    lines.push('# note: ' + String(draftNotes[ni]));
  }
  lines.push('model_scores:');
  lines.push('  ' + String(d.ref) + ':');
  var order = ['coding', 'instruction_following', 'overall', 'reasoning', 'vision'];
  for (var i = 0; i < order.length; i++) {
    var k = order[i];
    lines.push('    ' + k + ': ' + fields[k]);
  }
  lines.push('# requires secondary-source verification before applying to config/model-scores.yaml');
  return lines.join('\n') + '\n';
}

function writeDraft(cacheDir, sessionID, draft) {
  const p = proposalFile(cacheDir, sessionID);
  if (!cacheDir) return p;
  try {
    ensureDir(cacheDir);
    fs.writeFileSync(p, formatDraftYaml(draft), 'utf8');
  } catch {}
  return p;
}

module.exports = {
  ledgerPath: ledgerPath,
  readLedger: readLedger,
  appendEvent: appendEvent,
  startLedger: startLedger,
  clearLedger: clearLedger,
  computeDraft: computeDraft,
  writeDraft: writeDraft,
  formatDraftYaml: formatDraftYaml,
};
