'use strict';

/**
 * Optional decision-model refinement for task-type routing.
 *
 * Disabled when `opts.decisionRefine` is false. When enabled, the first
 * decision-typed model resolved from the pool (via the normal chain) is
 * used to POST a `choice` question to the SystemOne endpoint with the
 * current prompt as `state`. A confident answer
 * (`confidence >= decisionThreshold`, default 0.6) replaces the heuristic
 * task-type; anything else fails open to the heuristic.
 *
 * Replaces the former Jev config: instead of a single configured model id,
 * the pool of available decision models is used, gaining failover.
 */

const { TASK_TYPES } = require('./detect');
const { loadTaskTypes } = require('./tasktypes');
const { readAuthToken } = require('./auth');

const DEFAULT_DECISION_ENDPOINT = 'https://opencode.ai/zen/v1/systemone';
const DEFAULT_DECISION_THRESHOLD = 0.6;
const DEFAULT_DECISION_TIMEOUT_MS = 10000;
const DECISION_STATE_MAX_CHARS = 4000;

const FALLBACK_DECISION_CRITERIA = {
  plan: 'Planning, architecture, task breakdown',
  'issue-triage': 'Triage, label or route an issue',
  review: 'Review a diff or pull request',
  'ui-design': 'UI components, layout, CSS, design system',
  'ui-testing': 'E2E UI tests with Playwright or Cypress',
  'api-testing': 'REST API endpoints, integration tests',
  docs: 'README, changelog, documentation',
  debug: 'Crash, stack trace, bug reproduction and fix',
  refactor: 'Refactor, cleanup, tech debt',
  security: 'Vulnerability, CVE, XSS, hardening',
  code: 'Implement a feature, function or endpoint',
  'mechanical-engineer': 'CAD, OpenSCAD, mechanical design',
  generic: 'General work that fits no other class',
  'small-model': 'Trivial: commit message, title, summary',
  tts: 'TTS work: synthesize speech from text, choose voices and prosody.',
  speech: 'Speech work: realtime voice interaction and audio conversation.',
  embedding: 'Embedding work: produce vector representations for retrieval and similarity.',
  music: 'Music work: generate and compose audio/music.',
  decision: 'Decision work: classify, route and decide among options.',
  router: 'Router work: route requests to the right model or handler.',
  'tool-call': 'Tool-call work: invoke tools and functions reliably.',
  image: 'Image work: generate and edit images.',
  video: 'Video work: generate and edit video.',
  transcription: 'Transcription work: convert audio to text.',
};

function normalizeDecisionRefineOptions(raw = {}) {
  const decisionRefine = Boolean(
    raw.decisionRefine ?? raw['decision-refine'] ?? raw.decisionRefineEnabled ?? true,
  );
  let decisionThreshold = raw.decisionThreshold ?? raw['decision-threshold'] ?? DEFAULT_DECISION_THRESHOLD;
  decisionThreshold = Number(decisionThreshold);
  if (!Number.isFinite(decisionThreshold) || decisionThreshold < 0 || decisionThreshold > 1) {
    throw new Error(`Invalid decisionThreshold '${raw.decisionThreshold ?? raw['decision-threshold']}' (want 0..1).`);
  }
  let decisionTimeoutMs = raw.decisionTimeoutMs ?? raw['decision-timeout-ms'] ?? DEFAULT_DECISION_TIMEOUT_MS;
  decisionTimeoutMs = Number(decisionTimeoutMs);
  if (!Number.isFinite(decisionTimeoutMs) || decisionTimeoutMs <= 0) {
    throw new Error(`Invalid decisionTimeoutMs '${raw.decisionTimeoutMs ?? raw['decision-timeout-ms']}' (want > 0).`);
  }
  const decisionEndpoint = String(
    raw.decisionEndpoint ?? raw['decision-endpoint'] ?? DEFAULT_DECISION_ENDPOINT,
  ).trim() || DEFAULT_DECISION_ENDPOINT;
  return { decisionRefine, decisionThreshold, decisionTimeoutMs, decisionEndpoint };
}

function buildDecisionState({ prompt, files, agent } = {}) {
  const parts = [];
  const text = String(prompt ?? '').trim();
  if (text) parts.push(`Task: ${text}`);
  if (agent) parts.push(`Agent: ${String(agent)}`);
  if (Array.isArray(files) && files.length) parts.push(`Files: ${files.map(String).join(', ')}`);
  const state = parts.join('\n').trim();
  return state.length > DECISION_STATE_MAX_CHARS ? state.slice(0, DECISION_STATE_MAX_CHARS) : state;
}

function buildDecisionQuestions(taskTypes) {
  const criteria = {};
  if (taskTypes && typeof taskTypes === 'object' && !Array.isArray(taskTypes)) {
    for (const [name, meta] of Object.entries(taskTypes)) {
      const key = String(name).toLowerCase().trim();
      if (!key) continue;
      const crit =
        meta && typeof meta === 'object'
          ? String(meta.jev_criteria ?? meta.jevCriteria ?? meta.decision_criteria ?? '').trim()
          : '';
      if (crit) criteria[key] = crit;
    }
    if (Object.keys(criteria).length) {
      return {
        task: {
          type: 'choice',
          instructions: 'Which task class best describes the user request?',
          criteria,
        },
      };
    }
  }
  for (const t of TASK_TYPES) criteria[t] = FALLBACK_DECISION_CRITERIA[t] ?? t;
  return {
    task: {
      type: 'choice',
      instructions: 'Which task class best describes the user request?',
      criteria,
    },
  };
}

function parseDecisionAnswer(data) {
  const ans = data?.answers?.task ?? data?.answers?.taskType ?? data?.task;
  if (!ans || typeof ans !== 'object') return null;
  const choice = String(ans.choice ?? ans.value ?? ans.label ?? '').toLowerCase().trim();
  if (!choice) return null;
  const confidence = Number(ans.confidence ?? ans.probabilities?.[choice] ?? NaN);
  return {
    choice,
    confidence: Number.isFinite(confidence) ? confidence : null,
  };
}

async function callDecision({ state, opts, token, questions, model }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.decisionTimeoutMs);
  try {
    const res = await fetch(opts.decisionEndpoint, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'opencode-modelselect-plugin/0.1',
      },
      body: JSON.stringify({ model, state, questions: questions ?? buildDecisionQuestions() }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function refineTaskTypeWithDecision({ heuristic, prompt, files, agent, opts, token, taskTypes, cacheDir, decisionModel, decisionModels }) {
  // Normalize candidates into a list. A single pinned model wins; otherwise
  // use the provided list. Fall back to well-known SystemOne-servable Jev
  // models (the only models the OpenCode SystemOne gateway actually serves)
  // so refinement can succeed even when the decision pool is unservable.
  let candidates = [];
  if (decisionModel) candidates.push(String(decisionModel).trim());
  if (Array.isArray(decisionModels)) for (const m of decisionModels) if (m) candidates.push(String(m).trim());
  if (!candidates.length && opts && opts.decisionModel) candidates.push(String(opts.decisionModel).trim());
  const jevFallbacks = ['opencode-go/jev-1.14', 'opencode-go/jev-1.16', 'jev-1.14', 'jev-1.13', 'jev-1.13-free'];
  for (const m of jevFallbacks) if (!candidates.includes(m)) candidates.push(m);
  candidates = [...new Set(candidates.filter(Boolean))];
  if (!opts || !opts.decisionRefine) return { taskType: heuristic, decision: null, status: 'off' };
  const authToken = String(token || opts.token || '').trim() || (require('./auth').readAuthToken()?.token ?? '');
  if (!authToken) return { taskType: heuristic, decision: null, status: 'no-token' };
  if (!candidates.length) return { taskType: heuristic, decision: null, status: 'no-model' };
  const state = buildDecisionState({ prompt, files, agent });
  if (!state) return { taskType: heuristic, decision: null, status: 'empty' };
  let defs = taskTypes ?? null;
  if (!defs && cacheDir) {
    try {
      ({ taskTypes: defs } = await (require('./tasktypes').loadTaskTypes)(opts, cacheDir));
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] decision task-types skipped: ${err?.message ?? err}`);
      defs = null;
    }
  }
  const questions = buildDecisionQuestions(defs);
  const valid = Object.keys(questions.task.criteria);
  // Try each candidate model until one returns a usable, confident answer.
  // SystemOne only serves a subset (Jev models); pool entries may 400.
  let lastStatus = 'error';
  for (const model of candidates) {
    let parsed = null;
    try {
      const data = await callDecision({ state, opts, token: authToken, questions, model });
      parsed = parseDecisionAnswer(data);
    } catch (err) {
      if (opts.verbose) console.log(`[modelselect] decision skipped (${model}): ${err?.message ?? err}`);
      lastStatus = 'error';
      continue;
    }
    if (!parsed || !valid.includes(parsed.choice)) {
      lastStatus = 'unknown';
      continue;
    }
    if (parsed.confidence === null || parsed.confidence < opts.decisionThreshold) {
      if (opts.verbose) console.log(`[modelselect] decision low confidence (${model}): ${parsed.choice} ${parsed.confidence ?? 'none'}`);
      lastStatus = 'lowconf';
      continue;
    }
    if (opts.verbose) console.log(`[modelselect] decision task=${parsed.choice} conf=${parsed.confidence ?? '?'} model=${model} (heuristic=${heuristic})`);
    return { taskType: parsed.choice, decision: parsed, status: 'ok' };
  }
  return { taskType: heuristic, decision: null, status: lastStatus };
}

function decisionLabel({ status, decision } = {}) {
  if (status === 'ok' && decision) {
    const c = decision.confidence;
    const conf = typeof c === 'number' && Number.isFinite(c) ? String(Math.round(c * 100) / 100) : '?';
    return `${decision.choice}@${conf}`;
  }
  if (status === 'off' || status === 'pinned') return status;
  if (!status) return null;
  return `kept:${status}`;
}

module.exports = {
  normalizeDecisionRefineOptions,
  buildDecisionState,
  buildDecisionQuestions,
  parseDecisionAnswer,
  refineTaskTypeWithDecision,
  decisionLabel,
  DEFAULT_DECISION_ENDPOINT,
  DEFAULT_DECISION_THRESHOLD,
  DEFAULT_DECISION_TIMEOUT_MS,
};
