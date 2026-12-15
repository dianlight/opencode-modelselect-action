'use strict';

/**
 * max-cost budget selection — shared pure decision core.
 *
 * Vendored into `github-action/src/shared/core/` and
 * `plugin/src/shared/core/` by `scripts/build-core.js`; edit `core/`,
 * never the vendored copies.
 *
 * Extracted verbatim from the fail-closed GitHub Action, with one
 * policy-preserving change: the missing-ranking branch THROWS (the
 * action catches and fails with the identical message) instead of
 * calling the action's `fail()` helper — core stays side-effect free.
 */

const { normModelName } = require('./model-ref');
const { rowsForModel } = require('./catalog');

/**
 * Blended cost of a ranked row. Slim published rows carry only
 * `{model, score}`; when `index` (a `core/catalog.js` index) is given the
 * cost is read from the inventory instead — exact provider/id match for
 * qualified refs, else the cheapest known variant of the canonical model.
 */
function rankedCost(row, index) {
  if (!row || typeof row !== 'object') return null;
  const c = row.blended_cost;
  if (typeof c === 'number' && Number.isFinite(c) && c >= 0) return c;
  if (index && typeof row.model === 'string' && row.model) {
    const rows = rowsForModel(index, row.model);
    const ref = row.model;
    const slash = ref.indexOf('/');
    let candidates = rows;
    if (slash > 0) {
      const provider = ref.slice(0, slash).toLowerCase();
      const id = ref.slice(slash + 1);
      const exact = rows.filter((r) => r.provider === provider && r.id === id);
      if (exact.length) candidates = exact;
    }
    const known = candidates
      .map((r) => r.blended_cost)
      .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    if (known.length) return Math.min(...known);
  }
  return null;
}

function selectWithinBudget(entry, taskKey, tier, recommended, maxCost, index) {
  const ranked = entry ? entry[`${tier}_ranked`] : null;
  if (!Array.isArray(ranked)) {
    throw new Error(
      `Input 'max-cost' needs a '${tier}_ranked' best-to-worst ranking for ` +
        `task-type='${taskKey}' in the model config; regenerate ` +
        'data/model-config.json via maintenance.',
    );
  }
  const ordered = ranked
    .filter((r) => r && typeof r.model === 'string' && r.model)
    .slice()
    .sort((a, b) => {
      const sa = typeof a.score === 'number' ? a.score : -Infinity;
      const sb = typeof b.score === 'number' ? b.score : -Infinity;
      if (sb !== sa) return sb - sa;
      const ca = rankedCost(a, index);
      const cb = rankedCost(b, index);
      if (ca === null && cb === null) return 0;
      if (ca === null) return 1;
      if (cb === null) return -1;
      return ca - cb;
    });
  const wanted = normModelName(recommended);
  const rec = ordered.find((r) => normModelName(r.model) === wanted);
  const recCost = rec ? rankedCost(rec, index) : null;
  if (recCost !== null && recCost <= maxCost) {
    // Both branches must return a dispatchable, ranked-row-consistent ref.
    // An already provider-qualified recommendation is kept verbatim (the
    // GitHub Action's documented case-insensitive passthrough), while a
    // bare alias resolves to its canonical row spelling - the plugin
    // assigns this straight to the pick, and a provider-less model there is
    // not dispatchable.
    const model = String(recommended).includes('/') ? recommended : rec.model;
    return { model, cost: String(recCost) };
  }
  for (const row of ordered) {
    const c = rankedCost(row, index);
    if (c !== null && c <= maxCost) return { model: row.model, cost: String(c) };
  }
  const known = ordered.map((r) => rankedCost(r, index)).filter((c) => c !== null);
  const cheapest = known.length ? Math.min(...known) : null;
  return {
    model: null,
    hint:
      cheapest === null
        ? 'no ranked model has a known cost'
        : `cheapest ranked model costs $${cheapest}/1M`,
  };
}

module.exports = {
  rankedCost,
  selectWithinBudget,
};
