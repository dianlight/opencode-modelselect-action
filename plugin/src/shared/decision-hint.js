'use strict';

const DEFAULT_DECISION_HINT_TIMEOUT_MS = 800;

function normalizeDecisionHintOptions(raw = {}) {
  const decisionHint = Boolean(
    raw.decisionHint ?? raw['decision-hint'] ?? raw.decisionHintEnabled ?? false,
  );
  let decisionHintTimeoutMs = raw.decisionHintTimeoutMs ?? raw['decision-hint-timeout-ms'] ?? DEFAULT_DECISION_HINT_TIMEOUT_MS;
  decisionHintTimeoutMs = Number(decisionHintTimeoutMs);
  if (!Number.isFinite(decisionHintTimeoutMs) || decisionHintTimeoutMs <= 0) {
    decisionHintTimeoutMs = DEFAULT_DECISION_HINT_TIMEOUT_MS;
  }
  const opencodeVersion = String(raw.opencodeVersion ?? raw['opencode-version'] ?? '').trim();
  const capabilityDecisionClassify = Boolean(
    raw.capabilityDecisionClassify ?? raw['capability-decision-classify'] ?? raw.decisionClassifyAvailable ?? false,
  );
  return { decisionHint, decisionHintTimeoutMs, opencodeVersion, capabilityDecisionClassify };
}

function versionGte(a, b) {
  const pa = String(a || '').split('.').map((n) => Number(n) || 0);
  const pb = String(b || '').split('.').map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return true;
}

function isDecisionHintCapable(opts = {}) {
  if (!opts || !opts.decisionHint) return false;
  if (opts.capabilityDecisionClassify) return true;
  if (opts.opencodeVersion && versionGte(opts.opencodeVersion, '2.4.6')) return true;
  return false;
}

function parseDecisionHintAnswer(data, knownTaskTypes) {
  const allowed = new Set((knownTaskTypes || []).map((t) => String(t).toLowerCase().trim()).filter(Boolean));
  if (allowed.size === 0) return null;
  if (!data || typeof data !== 'object') return null;
  let candidate = null;
  if (typeof data.taskType === 'string') candidate = data.taskType;
  else if (data.answers && typeof data.answers === 'object') {
    const a = data.answers.taskType ?? data.answers.task ?? data.answers.label;
    if (typeof a === 'string') candidate = a;
    else if (a && typeof a === 'object') candidate = a.choice ?? a.value ?? a.label;
  } else if (typeof data.choice === 'string') candidate = data.choice;
  if (typeof candidate !== 'string') return null;
  const norm = candidate.toLowerCase().trim();
  if (!norm || !allowed.has(norm)) return null;
  return norm;
}

async function runDecisionHint({ prompt, knownTaskTypes, opts, invoke }) {
  if (!isDecisionHintCapable(opts)) return { taskType: null, source: 'unavailable' };
  const timeoutMs = Number(opts.decisionHintTimeoutMs) > 0 ? Number(opts.decisionHintTimeoutMs) : DEFAULT_DECISION_HINT_TIMEOUT_MS;
  const controller = { timedOut: false };
  let timer = null;
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => (typeof invoke === 'function' ? invoke({ prompt, knownTaskTypes, timeoutMs }) : null)),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          controller.timedOut = true;
          resolve(null);
        }, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (controller.timedOut) return { taskType: null, source: 'timeout' };
    const parsed = parseDecisionHintAnswer(result, knownTaskTypes);
    if (!parsed) return { taskType: null, source: 'invalid' };
    return { taskType: parsed, source: 'decision-classifier' };
  } catch {
    if (timer) clearTimeout(timer);
    return { taskType: null, source: 'error' };
  }
}

module.exports = {
  normalizeDecisionHintOptions,
  isDecisionHintCapable,
  parseDecisionHintAnswer,
  runDecisionHint,
  DEFAULT_DECISION_HINT_TIMEOUT_MS,
};
