'use strict';

/**
 * Canonical provider slugs.
 *
 * OpenCode's runtime prefixes console-connected external providers with
 * `console-` (`console-openrouter`, `console-vercel-ai-gateway`, …), while
 * the model registry, provider catalog and chain rows carry the bare catalog
 * slug (`openrouter`, `vercel-ai-gateway`). Every key the plugin compares —
 * runtime-inventory sets, availability provider maps, latch and failed-ref
 * ledgers — must agree on ONE form, so the runtime form canonicalizes to the
 * catalog slug. Ids without the prefix pass through (lowercased, matching
 * `normalizeRef` in the shared core; model ids keep their case).
 */

const CONSOLE_PREFIX = 'console-';

/** `console-openrouter` → `openrouter`; any other id → lowercased id. */
function canonicalProviderID(providerID) {
  const s = String(providerID == null ? '' : providerID).trim().toLowerCase();
  return s.startsWith(CONSOLE_PREFIX) ? s.slice(CONSOLE_PREFIX.length) : s;
}

/**
 * Canonical `provider/model` ref: provider canonicalized, model preserved.
 * Accepts a ref string or a row-like object (`provider`/`providerID` +
 * `id`/`modelID`/`model`), mirroring the shared core's `refKey`.
 */
function canonicalRef(value) {
  if (value && typeof value === 'object') {
    const provider = canonicalProviderID(value.provider ?? value.providerID ?? '');
    const model = String(value.id ?? value.modelID ?? value.model ?? '').trim();
    return provider && model ? `${provider}/${model}` : '';
  }
  const s = String(value == null ? '' : value).trim();
  const i = s.indexOf('/');
  if (i <= 0 || i === s.length - 1) return s;
  const provider = canonicalProviderID(s.slice(0, i));
  const model = s.slice(i + 1);
  return provider && model ? `${provider}/${model}` : s;
}

module.exports = {
  CONSOLE_PREFIX,
  canonicalProviderID,
  canonicalRef,
};
