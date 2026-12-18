'use strict';

/**
 * Shared heuristics: repo signals + prompt + touched files + agent tag
 * vote for a task-type. Deterministic, sync where possible, no network.
 *
 * Weights (of 100): prompt 50, touched files 25, repo structure 15,
 * agent tag 10. Highest score wins; ties fall back to 'generic', except
 * the small-model fast-path which wins outright on explicit triggers.
 */

const TASK_TYPES = [
  'plan',
  'issue-triage',
  'review',
  'ui-design',
  'ui-testing',
  'api-testing',
  'docs',
  'debug',
  'refactor',
  'security',
  'code',
  'mechanical-engineer',
  'generic',
  'small-model',
  'tts',
  'speech',
  'embedding',
  'music',
  'decision',
  'router',
  'tool-call',
  'image',
  'video',
  'transcription',
];

// [regex, task-type, points (of the 50 prompt points, scaled later)]
const PROMPT_RULES = [
  [/commit\s*(message|msg)|conventional\s*commit|generate.*commit/i, 'small-model', 50],
  [/^(title|rename (session|conversation)|summar(y|ise)( this| conversation)?)$/i, 'small-model', 50],
  [/\bplan\b|architect|task breakdown|decompos/i, 'plan', 40],
  [/\btriage\b|label (this )?issue|categorize|route this/i, 'issue-triage', 40],
  [/\breview\b|\bdiff\b|pull request|\bpr\b.*(review|comment)/i, 'review', 40],
  [/component|layout|mockup|figma|tailwind|css\b|design system/i, 'ui-design', 40],
  [/playwright|cypress|\be2e\b|selenium/i, 'ui-testing', 40],
  [/openapi|postman|endpoint|integration test|rest api/i, 'api-testing', 35],
  [/readme|changelog|docstring|\bdocs?\b.*(write|update|generate)/i, 'docs', 35],
  [/stack ?trace|crash|repro(duce|duction)?|exception|segfault|\bbug\b.*(fix|triage)/i, 'debug', 40],
  [/refactor|cleanup|tech.?debt|rename.*(var|function|module)/i, 'refactor', 35],
  [/\bcve\b|vuln|exploit|xss|sqli|hardening|threat model/i, 'security', 40],
  [/implement|feature|function|class|endpoint.*(add|create)/i, 'code', 30],
  [/\bcad\b|openscad|thermo|finite element|tolerance|material.*(select|propert)/i, 'mechanical-engineer', 40],
  [/\btts\b|text.to.speech|synthesize (speech|voice)|voice (generation|synthesis)/i, 'tts', 40],
  [/\bspeech\b.*(realtime|real.time|voice chat|audio conversation)|voice chat|realtime (audio|speech)/i, 'speech', 40],
  [/\bembedding(s)?\b|vectoriz|vector (search|store|db)|embed (text|document)/i, 'embedding', 40],
  [/\bmusic\b.*(generat|compos)|audio (generat|compos)|compose (music|audio)/i, 'music', 40],
  [/\bclassify\b|classify (text|input)|decision (tree|rule)|route (request|query)/i, 'decision', 35],
  [/\brouter\b|model rout|dispatch (request|model)|orchestrat/i, 'router', 35],
  [/tool (call|use|invocation)|function call|agent tool/i, 'tool-call', 35],
  [/image (generat|edit|create)|generate (an )?image|text.to.image/i, 'image', 40],
  [/video (generat|edit|create)|generate (a )?video|text.to.video/i, 'video', 40],
  [/transcrib|speech.to.text|audio to text|whisper/i, 'transcription', 40],
];

const FILE_RULES = [
  [/\.scad$|\.stl$|\.step$|\.stp$|\.f3d$/i, 'mechanical-engineer', 25],
  [/\.tsx$|\.vue$|\.css$|\.scss$|tailwind/i, 'ui-design', 20],
  [/playwright|cypress|e2e|__tests__.*ui/i, 'ui-testing', 20],
  [/openapi.*\.ya?ml|postman.*\.json|api.*test/i, 'api-testing', 18],
  [/\.md$|changelog|docs?\//i, 'docs', 15],
  [/Dockerfile|docker-compose|ci\.ya?ml|\.github\//i, 'generic', 5],
  [/\.(ts|js|py|go|rs|java)$/i, 'code', 12],
  [/\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i, 'transcription', 12],
  [/\.(png|jpg|jpeg|gif|webp|svg)$/i, 'image', 8],
  [/\.(mp4|mov|webm|mkv|avi)$/i, 'video', 8],
];

const AGENT_BOOST = {
  reviewer: 'review',
  review: 'review',
  docs: 'docs',
  frontend: 'ui-design',
  qa: 'ui-testing',
  tester: 'ui-testing',
  security: 'security',
  planner: 'plan',
  tts: 'tts',
  speech: 'speech',
  embedder: 'embedding',
  composer: 'music',
  router: 'router',
  'tool-user': 'tool-call',
  imager: 'image',
  videographer: 'video',
  transcriber: 'transcription',
};

function zeroScores() {
  return Object.fromEntries(TASK_TYPES.map((t) => [t, 0]));
}

function scorePrompt(prompt) {
  const scores = zeroScores();
  const text = String(prompt ?? '');
  if (!text.trim()) return scores;
  for (const [re, task, pts] of PROMPT_RULES) {
    if (re.test(text)) scores[task] += pts;
  }
  return scores;
}

function scoreFiles(files) {
  const scores = zeroScores();
  for (const f of files ?? []) {
    const name = String(f ?? '');
    for (const [re, task, pts] of FILE_RULES) {
      if (re.test(name)) scores[task] += pts;
    }
  }
  return scores;
}

function detectRepoSignals({ stackFiles = [], hasUI = false, hasE2E = false, hasMech = false, fileCount = 0 } = {}) {
  return { stackFiles, hasUI, hasE2E, hasMech, fileCount };
}

function scoreRepo(signals) {
  const scores = zeroScores();
  if (!signals) return scores;
  if (signals.hasMech) scores['mechanical-engineer'] += 15;
  if (signals.hasE2E) scores['ui-testing'] += 10;
  if (signals.hasUI) scores['ui-design'] += 10;
  if ((signals.stackFiles ?? []).length > 0) scores.code += 5;
  if ((signals.fileCount ?? 0) === 0) scores.generic += 5;
  return scores;
}

function scoreAgent(agent) {
  const scores = zeroScores();
  const key = String(agent ?? '').toLowerCase().trim();
  if (!key) return scores;
  const task = AGENT_BOOST[key] ?? (TASK_TYPES.includes(key) ? key : null);
  if (task) scores[task] += 10;
  return scores;
}

/**
 * Multilingual acknowledgement / go-ahead matcher (IT + EN).
 * Used only as a second opinion: the primary continuation signal is a
 * zero heuristic score. Matches messages composed solely of ack words —
 * "sì, procedi", "vai pure", "va bene, procedi pure", "do it", "go ahead"
 * — in any combination, not new tasks containing those words alongside
 * other content (unknown words fail the match, long messages fail too).
 */
const ACK_WORDS = new Set(
  [
    'si', 'sì', 'vai', 'procedi', 'procedo', 'continua', 'continuo', 'fai', 'faccio', 'fate',
    'pure', 'bene', 'va', 'perfetto', 'ok', 'okay', 'certo', 'esatto', 'confermo', 'conferma',
    'avanti', 'dai', 'prego', 'grazie', 'volentieri', 'assolutamente', 'esattamente',
    'yes', 'yeah', 'yep', 'yup', 'sure', 'do', 'it', 'go', 'ahead', 'proceed', 'continue',
    'sounds', 'looks', 'good', 'great', 'fine', 'by', 'me', 'lgtm', 'please', 'okay',
  ].map((w) => w.toLowerCase()),
);

function isAck(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 120) return false;
  const words = t
    .toLowerCase()
    .replace(/[.,!…?;:()"'«»—–-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return false;
  return words.every((w) => ACK_WORDS.has(w));
}

/**
 * Heuristic signal strength of the current turn, excluding the generic
 * repo baseline. Zero means the prompt/files/agent carry no task
 * information (any language, any length) — the continuation case.
 */
function signalStrength({ prompt, files, agent } = {}) {
  const p = scorePrompt(prompt);
  const f = scoreFiles(files);
  const a = scoreAgent(agent);
  let sum = 0;
  for (const t of TASK_TYPES) {
    if (t === 'generic') continue;
    sum += (p[t] ?? 0) + (f[t] ?? 0) + (a[t] ?? 0);
  }
  return sum;
}

function isLowSignal({ prompt, files, agent } = {}) {
  return signalStrength({ prompt, files, agent }) <= 0;
}

/**
 * Normalize an agent -> task-type pin map (keys case-insensitive).
 * Accepts a plain object or a JSON string. Values must be known
 * task-type keys. Throws on anything else.
 */
function normalizeAgentMap(map) {
  if (!map) return {};
  let src = map;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      throw new Error('agentTaskMap string must be JSON (object of agent -> task-type).');
    }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    throw new Error('agentTaskMap must be an object of agent -> task-type.');
  }
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    const task = String(v ?? '').toLowerCase();
    if (!TASK_TYPES.includes(task)) {
      throw new Error(`Unknown task-type '${v}' in agentTaskMap for agent '${k}'.`);
    }
    out[String(k).toLowerCase().trim()] = task;
  }
  return out;
}

/**
 * Combine votes with fixed weights. Resolution order:
 *   1. `fixedTaskType` (absolute override, kept for backward compat)
 *   2. `agentTaskMap` pin for the current agent tag (outright, beats
 *      even the small-model fast-path: an explicit pin is user intent)
 *   3. small-model fast-path on explicit triggers
 *   4. weighted heuristics (prompt 50 + files 25 + repo 15 + agent 10)
 *   5. `defaultTaskType` when prompt/files/agent score nothing
 *      (a repo-only baseline never decides alone) or on ties
 *      (default 'generic')
 * Returns { taskType, scores }.
 */
function inferTaskType({ prompt, files, repo, agent, fixedTaskType, agentTaskMap, defaultTaskType } = {}) {
  if (fixedTaskType && fixedTaskType !== 'auto') {
    const t = String(fixedTaskType).toLowerCase();
    if (!TASK_TYPES.includes(t)) throw new Error(`Unknown task-type '${fixedTaskType}'.`);
    return { taskType: t, scores: { [t]: 100 }, override: true };
  }
  const map = normalizeAgentMap(agentTaskMap);
  const agentKey = String(agent ?? '').toLowerCase().trim();
  if (agentKey && map[agentKey]) {
    const t = map[agentKey];
    return { taskType: t, scores: { [t]: 100 }, override: true, via: 'agent-map' };
  }
  const fallback =
    defaultTaskType && defaultTaskType !== 'auto' ? String(defaultTaskType).toLowerCase() : 'generic';
  if (!TASK_TYPES.includes(fallback)) throw new Error(`Unknown defaultTaskType '${defaultTaskType}'.`);
  const p = scorePrompt(prompt);
  // Small-model fast-path: explicit triggers win outright, never a tie-break.
  if (p['small-model'] >= 50) return { taskType: 'small-model', scores: p, fastPath: true };
  const f = scoreFiles(files);
  const r = scoreRepo(repo);
  const a = scoreAgent(agent);
  const total = zeroScores();
  for (const t of TASK_TYPES) total[t] = p[t] + f[t] + r[t] + a[t];
  let best = 'generic';
  let bestScore = -1;
  let tied = false;
  for (const t of TASK_TYPES) {
    if (t === 'generic') continue;
    if (total[t] > bestScore) {
      bestScore = total[t];
      best = t;
      tied = false;
    } else if (total[t] === bestScore) {
      tied = true;
    }
  }
  // Fallback when prompt/files/agent contribute nothing (a repo-only
  // baseline like stackFiles +5 must not decide alone) or on ties.
  let signalBest = 0;
  for (const t of TASK_TYPES) {
    if (t === 'generic') continue;
    const s = p[t] + f[t] + a[t];
    if (s > signalBest) signalBest = s;
  }
  if (bestScore <= 0 || tied || signalBest <= 0) return { taskType: fallback, scores: total };
  return { taskType: best, scores: total };
}

module.exports = {
  TASK_TYPES,
  inferTaskType,
  normalizeAgentMap,
  scorePrompt,
  scoreFiles,
  scoreRepo,
  scoreAgent,
  detectRepoSignals,
  isAck,
  signalStrength,
  isLowSignal,
};
