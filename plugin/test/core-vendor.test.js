'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

describe('vendored shared core', () => {
  it('matches the canonical core/ sources byte-for-byte', () => {
    // Fails with the script's drift list when someone edits a vendored
    // copy (or forgets `mise run build-core` after a core/ change).
    const out = execFileSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'build-core.js'), '--check'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    assert.match(out, /in sync/);
  });

  it('fails on an orphaned vendored file with no core/ source', () => {
    // The check must enumerate the destination, not only core/ sources, or a
    // vendored copy left behind by a deleted source would pass silently.
    const orphan = path.join(ROOT, 'plugin', 'src', 'shared', 'core', 'orphan-check.js');
    fs.writeFileSync(orphan, '// no core/ source backs this file\n');
    try {
      assert.throws(
        () =>
          execFileSync(
            process.execPath,
            [path.join(ROOT, 'scripts', 'build-core.js'), '--check'],
            { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' },
          ),
        (error) => {
          assert.equal(error.status, 1);
          assert.match(String(error.stderr), /orphan-check\.js/);
          return true;
        },
      );
    } finally {
      fs.unlinkSync(orphan);
    }
  });
});
