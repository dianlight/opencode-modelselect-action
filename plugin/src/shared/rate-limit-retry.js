'use strict';

/**
 * Bounded wait-and-retry for short rate-limit windows (Node-only).
 *
 * When a chain exhausts, a fresh `rate-limit` latch may name the concrete ref
 * that actually tripped the shared 429 backoff in its `triggerRef` field (or,
 * for older entries, in its `detail`, e.g.
 * `http 429 (orcarouter/deepseek/deepseek-v4-flash-free)` or
 * `stateless auto-small 429 (provider/model)`). Instead of surfacing the error
 * immediately, wait for those latches to end in ascending `until` (rate-limit
 * end) order and retry ONLY the trigger refs — bounded by a total sleep budget
 * (`rateLimitRetryBudgetMs`, default 10 minutes = the shared 429 window,
 * configurable in plugin options). A ref whose full wait does not fit the
 * remaining budget is not retried early — planning stops there so no model is
 * dispatched before its rate limit actually ends.
 *
 * Pure helpers (`parseTriggerRef`, `collectRateLimitRetries`,
 * `planRateLimitRetries`) have no fs/timer effects; `waitAndPlanRateLimitRetries`
 * performs the sleeps, clears the consumed latch keys, and never throws.
 */

const { latchEntries, freeQuotaFresh } = require('./routing');
const { normalizeRef } = require('./core/chain');
const { SHARED_RATE_LIMIT_TTL_MS } = require('./core/free-quota');
const { readFreeQuota, normalizeLatchKind, clearFreeQuotaKeys } = require('./freequota');

const DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS = SHARED_RATE_LIMIT_TTL_MS;

const TRIGGER_REF_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+$/;

/**
 * Parse a concrete `provider/model` trigger ref from a latch detail:
 * 1. the last parenthesized valid ref anywhere in the detail (current writers
 *    append `(provider/model)`), then
 * 2. the last bare `provider/model` token (e.g. "429 on provider/model").
 * Strict ref shape and URL/leading-slash rejection keep prose out.
 */
function parseTriggerRef(detail) {
  const text = String(detail ?? '');
  let last = '';
  const parenRe = /\(([A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+)\)/g;
  let match;
  while ((match = parenRe.exec(text))) last = match[1];
  if (last) return normalizeRef(last);
  const tokenRe = /(?:^|[\s(:,])([A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+)(?=[\s),;]|$)/g;
  while ((match = tokenRe.exec(text))) {
    const token = match[1];
    if (!/^https?$/i.test(token.split('/')[0])) last = token;
  }
  return last ? normalizeRef(last) : '';
}

/**
 * Fresh rate-limit latch entries with a concrete trigger ref, sorted by
 * `until` ascending (the order their rate limits end) and deduped by ref.
 * Shared `'*'` latches contribute the ref from `detail`; per-model latches
 * fall back to their key when `detail` has no parenthesized ref.
 */
function collectRateLimitRetries(raw, now = Date.now()) {
  const t = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const fresh = latchEntries(raw).filter(
    (e) => freeQuotaFresh(e, t) && normalizeLatchKind(e.kind) === 'rate-limit',
  );
  const byRef = new Map();
  for (const entry of fresh) {
    const explicit = typeof entry.triggerRef === 'string' && TRIGGER_REF_RE.test(entry.triggerRef.trim())
      ? normalizeRef(entry.triggerRef.trim())
      : '';
    const ref = explicit || parseTriggerRef(entry.detail) || (entry.key !== '*' ? normalizeRef(entry.key) : '');
    if (!ref) continue;
    const until = Number(entry.until);
    const prev = byRef.get(ref);
    if (prev) {
      prev.keys.push(entry.key);
      if (until < prev.until) prev.until = until;
    } else {
      byRef.set(ref, { ref, until, keys: [entry.key] });
    }
  }
  return [...byRef.values()].sort(
    (a, b) => a.until - b.until || String(a.ref).localeCompare(String(b.ref)),
  );
}

/**
 * Assign full sequential sleeps to the sorted entries while the cumulative
 * total stays within `budgetMs`. A ref whose remaining wait exceeds the budget
 * is NOT truncated or retried early — planning stops there.
 */
function planRateLimitRetries(entries, now = Date.now(), budgetMs = DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS) {
  let remaining = Math.max(0, Number(budgetMs) || 0);
  let cursor = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const plan = [];
  for (const entry of (Array.isArray(entries) ? entries : [])) {
    const wait = Math.max(0, Number(entry.until) - cursor);
    if (wait > remaining) break;
    remaining -= wait;
    cursor += wait;
    plan.push({ ...entry, sleepMs: wait });
  }
  return plan;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve) => {
    if (!(ms > 0) || signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

/**
 * Read fresh rate-limit latches, sleep in expiry order within `budgetMs`,
 * clear the consumed latch keys, and return `{ refs, sleptMs }` in the order
 * their rate limits end. `sleep` is injectable for tests. Never throws.
 */
async function waitAndPlanRateLimitRetries(
  cacheDir,
  { budgetMs = DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS, now = Date.now(), sleep = sleepAbortable, signal } = {},
) {
  const budget = Math.max(0, Number(budgetMs) || 0);
  if (!cacheDir || budget <= 0 || signal?.aborted) return { refs: [], sleptMs: 0 };
  try {
    const plan = planRateLimitRetries(collectRateLimitRetries(readFreeQuota(cacheDir), now), now, budget);
    if (!plan.length) return { refs: [], sleptMs: 0 };
    const refs = [];
    let sleptMs = 0;
    for (const step of plan) {
      if (step.sleepMs > 0) {
        await sleep(step.sleepMs, signal);
        if (signal?.aborted) break;
        sleptMs += step.sleepMs;
      }
      clearFreeQuotaKeys(cacheDir, step.keys, now + sleptMs);
      if (!refs.includes(step.ref)) refs.push(step.ref);
    }
    return { refs, sleptMs };
  } catch {
    return { refs: [], sleptMs: 0 };
  }
}

module.exports = {
  DEFAULT_RATE_LIMIT_RETRY_BUDGET_MS,
  parseTriggerRef,
  collectRateLimitRetries,
  planRateLimitRetries,
  sleepAbortable,
  waitAndPlanRateLimitRetries,
};
