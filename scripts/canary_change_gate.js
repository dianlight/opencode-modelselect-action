#!/usr/bin/env node
/**
 * canary_change_gate.js — decide whether the canary release pipeline should
 * produce a canary release.
 *
 * Rule: produce a canary ONLY IF there are changes from the previous release.
 * "Previous release" = the most recently created release tag of ANY kind:
 *   - stable:  `plugin-v*`        (release-plugin.yml, `latest` dist-tag)
 *   - canary:  `plugin-canary-v*` (this pipeline, `canary` dist-tag)
 *
 * "Changes" = the published tree differs from the last release. We compare
 * CONTENT, not commit timestamps: `git diff --quiet <base> HEAD -- plugin`.
 * Only changes inside `plugin/` count, because that is the only tree that is
 * published. No previous release tag at all => no baseline => produce a canary.
 *
 * Strictness: if git cannot determine the answer (not a repo, missing ref,
 * `git diff` error), the script FAILS (non-zero exit, no `skip=false` output).
 * A canary is produced only when a change is positively detected; indeterminate
 * state must not silently publish.
 *
 * Requires checkout with `fetch-depth: 0` and `fetch-tags: true`.
 *
 * Output: prints `skip=true|false`; appends `skip=...` to $GITHUB_OUTPUT when
 * set. Exit 0 on a determined answer; exit 1 on indeterminate state.
 *
 * Test hook: when `CANARY_GATE_INPUT_JSON` is set, git is not invoked; the
 * JSON object supplies facts directly. Shape:
 *   { "baseTag": string, "changedSinceLastRelease": boolean }
 * Missing/empty `baseTag` means "no previous release". Used by the sim pack.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const STABLE_TAG_GLOB = 'refs/tags/plugin-v*';
const CANARY_TAG_GLOB = 'refs/tags/plugin-canary-v*';
const PLUGIN_PATH = process.env.PLUGIN_PATH || 'plugin';

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/** Most recently created tag across both channels, or '' when none. */
function latestReleaseTag(cwd) {
  const out = git(
    ['for-each-ref', '--sort=-creatordate', '--count=1', '--format=%(refname:short)', STABLE_TAG_GLOB, CANARY_TAG_GLOB],
    cwd,
  );
  return out;
}

/**
 * Content compare `plugin/` between `base` and `head`.
 * Returns true when they differ. exit 0 => no diff; exit 1 => diff;
 * any other failure => throw (indeterminate, must not publish).
 */
function changedSince(cwd, base, head, path) {
  try {
    execFileSync('git', ['diff', '--quiet', base, head, '--', path], { cwd, stdio: 'ignore' });
    return false;
  } catch (err) {
    if (err && err.status === 1) return true;
    throw err;
  }
}

/**
 * Pure decision. `facts`:
 *   baseTag: string               last release tag, '' when no previous release
 *   changedSinceLastRelease: bool published tree differs from last release
 * Returns { skip }. skip=true => no canary.
 */
function evaluateGate(facts) {
  const baseTag = (facts && typeof facts.baseTag === 'string') ? facts.baseTag.trim() : '';
  const hasBase = baseTag.length > 0;
  const changed = hasBase ? Boolean(facts && facts.changedSinceLastRelease) : true;
  return { skip: hasBase && !changed, baseTag, changed };
}

function readInjectedFacts() {
  const raw = process.env.CANARY_GATE_INPUT_JSON;
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  return evaluateGate(parsed);
}

function gatherFacts(cwd) {
  const baseTag = latestReleaseTag(cwd); // throws on git error -> indeterminate
  if (!baseTag) {
    return evaluateGate({ baseTag: '', changedSinceLastRelease: true });
  }
  const changed = changedSince(cwd, baseTag, 'HEAD', PLUGIN_PATH);
  return evaluateGate({ baseTag, changedSinceLastRelease: changed });
}

function emit(skip) {
  const line = `skip=${skip ? 'true' : 'false'}`;
  console.log(line);
  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    fs.appendFileSync(out, `${line}\n`);
  }
}

function main() {
  const cwd = process.env.GITHUB_WORKSPACE || process.cwd();
  let result;
  try {
    result = readInjectedFacts() || gatherFacts(cwd);
  } catch (err) {
    console.error(`canary_change_gate: cannot determine changes from previous release: ${err && err.message ? err.message : err}`);
    // Indeterminate state must NOT produce a canary.
    process.exit(1);
  }
  emit(result.skip);
}

if (require.main === module) {
  main();
}

module.exports = { evaluateGate, changedSince, latestReleaseTag };
