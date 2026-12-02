#!/usr/bin/env node
/**
 * plugin_canary_version.js — compute the daily canary version for the
 * modelselect plugin npm package.
 *
 * Canary releases are semver prereleases of the stable version declared in
 * plugin/package.json, mirroring the @openchamber/sdk canary scheme:
 *
 *   <stable>-canary.<yyyymmdd>.<seq>
 *
 * e.g. 1.2.0-canary.20261202.1. The release-plugin-canary GitHub Action
 * publishes the newest canary under the `canary` dist-tag; stable releases
 * keep publishing under `latest` via the tag-driven release-plugin workflow
 * (`plugin-v*` tags).
 *
 * Prints the canary version to stdout. Intended usage:
 *   CANARY_VERSION="$(node scripts/plugin_canary_version.js)"
 */

const { execSync } = require('child_process');
const fs = require('node:fs');
const path = require('node:path');

const PKG_DIR = path.join('plugin');
const PKG_NAME = '@dianlight/opencode-modelselect-plugin';

function sh(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return '';
  }
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), PKG_DIR, 'package.json'), 'utf8'));
  const base = pkg.version;
  const day = process.env.CANARY_DATE || new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `${base}-canary.${day}.`;
  const raw = process.env.CANARY_VERSIONS_JSON || sh(`npm view ${PKG_NAME} versions --json`);
  let versions = [];
  try {
    const parsed = JSON.parse(raw || '[]');
    versions = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    versions = [];
  }
  const seqs = versions
    .filter((v) => typeof v === 'string' && v.startsWith(prefix))
    .map((v) => parseInt(v.slice(prefix.length), 10))
    .filter((n) => Number.isInteger(n));
  const seq = seqs.length > 0 ? Math.max(...seqs) + 1 : 1;
  console.log(`${base}-canary.${day}.${seq}`);
}

main();
