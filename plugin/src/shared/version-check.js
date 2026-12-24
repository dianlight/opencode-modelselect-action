'use strict';

/**
 * Shared version comparison helper.
 *
 * `versionAtLeast(version, floor)` returns true when `version` is >= `floor`
 * using numeric major.minor.patch comparison. Pre-release suffixes
 * (everything after the first `-`) are ignored, a leading `v` is stripped,
 * missing/non-numeric segments are treated as 0, and only the first three
 * segments are considered.
 */

function versionAtLeast(version, floor) {
  const parse = (value) =>
    String(value ?? '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .slice(0, 3)
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const actual = parse(version);
  const minimum = parse(floor);
  for (let i = 0; i < minimum.length; i += 1) {
    const have = actual[i] ?? 0;
    if (have !== minimum[i]) return have > minimum[i];
  }
  return true;
}

module.exports = { versionAtLeast };