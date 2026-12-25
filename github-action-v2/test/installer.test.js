'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mod = require('../src/index.js');

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function streamOf(chunks) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, body: streamOf([body]) };
}

async function expectFail(promise) {
  let thrown;
  try { await promise; } catch (err) { thrown = err; }
  assert.ok(thrown && /EXIT:1/.test(thrown.message), `expected process.exit(1), got ${thrown?.message}`);
}

/**
 * Isolated installer harness: real temp HOME/GITHUB_PATH, mocked global fetch,
 * mocked child processes (extraction + --version), mocked process.exit.
 */
function withInstaller(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-installer-'));
  const home = path.join(root, 'home');
  const pathFile = path.join(root, 'github-path.txt');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(pathFile, '');

  const origFetch = globalThis.fetch;
  const origExec = childProcess.execFileSync;
  const origExit = process.exit;
  const origError = console.error;
  const origLog = console.log;
  const origEnv = { ...process.env };

  const state = {
    root,
    home,
    pathFile,
    fetchCalls: [],
    execCalls: [],
    errors: [],
    notices: [],
    fetchImpl: null,
    execImpl: null,
    binaryContent: '#!/bin/sh\necho opencode 2.6.7\n',
  };

  globalThis.fetch = async (url, init) => {
    state.fetchCalls.push({ url, init });
    if (state.fetchImpl) return state.fetchImpl(url, init);
    throw new Error(`unexpected fetch ${url}`);
  };
  childProcess.execFileSync = (prog, args, opts) => {
    state.execCalls.push({ prog, args, opts });
    if (state.execImpl) return state.execImpl(prog, args, opts);
    if (prog === 'tar' || prog === 'unzip') {
      const flag = prog === 'tar' ? '-C' : '-d';
      const dir = args[args.indexOf(flag) + 1];
      fs.writeFileSync(path.join(dir, 'opencode'), state.binaryContent, { mode: 0o755 });
      return '';
    }
    if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
    throw new Error(`unexpected exec: ${prog} ${args.join(' ')}`);
  };
  process.exit = (code) => { throw new Error(`EXIT:${code}`); };
  console.error = (...args) => { state.errors.push(args.join(' ')); };
  console.log = (...args) => { state.notices.push(args.join(' ')); };

  for (const key of Object.keys(process.env)) {
    if (key.startsWith('INPUT_')) delete process.env[key];
  }
  process.env.GITHUB_PATH = pathFile;

  const restore = () => {
    globalThis.fetch = origFetch;
    childProcess.execFileSync = origExec;
    process.exit = origExit;
    console.error = origError;
    console.log = origLog;
    process.env = origEnv;
    fs.rmSync(root, { recursive: true, force: true });
  };
  try {
    const result = fn(state);
    if (result && typeof result.then === 'function') return Promise.resolve(result).finally(restore);
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

function mockDownloads(state, { archive, sumsText }) {
  state.fetchImpl = async (url) => {
    if (String(url).endsWith('/SHA256SUMS')) return response(sumsText);
    if (String(url).endsWith('.tar.gz') || String(url).endsWith('.zip')) return response(archive);
    return response('', 404);
  };
}

describe('pinned OpenCode 2 release sources', () => {
  it('selects the matching asset for darwin/linux × x64/arm64', () => {
    assert.equal(mod.releaseAssetName('darwin', 'arm64'), 'opencode-darwin-arm64.zip');
    assert.equal(mod.releaseAssetName('darwin', 'x64'), 'opencode-darwin-x64.zip');
    assert.equal(mod.releaseAssetName('linux', 'x64'), 'opencode-linux-x64.tar.gz');
    assert.equal(mod.releaseAssetName('linux', 'arm64'), 'opencode-linux-arm64.tar.gz');
  });

  it('fails closed on unsupported platform/arch', () => {
    withInstaller((state) => {
      assert.throws(() => mod.releaseAssetName('win32', 'x64'), /EXIT:1/);
      assert.throws(() => mod.releaseAssetName('linux', 'ia32'), /EXIT:1/);
      assert.ok(state.errors.some((m) => /Unsupported OpenCode 2 release platform/.test(m)));
      assert.ok(state.errors.some((m) => /Unsupported OpenCode 2 release architecture/.test(m)));
    });
  });

  it('derives release URLs from the pinned version unless overridden', () => {
    withInstaller(() => {
      const defaults = mod.installSources({ platform: 'linux', arch: 'x64' });
      assert.equal(defaults.version, mod.DEFAULT_OPENCODE_VERSION);
      assert.equal(defaults.base, `https://github.com/anomalyco/opencode/releases/download/${mod.DEFAULT_OPENCODE_VERSION}`);
      assert.equal(defaults.sumsUrl, `${defaults.base}/SHA256SUMS`);
      assert.equal(defaults.archiveUrl, `${defaults.base}/opencode-linux-x64.tar.gz`);

      process.env['INPUT_OPENCODE-VERSION'] = 'v2.9.0';
      const bumped = mod.installSources({ platform: 'darwin', arch: 'arm64' });
      assert.equal(bumped.sumsUrl, 'https://github.com/anomalyco/opencode/releases/download/v2.9.0/SHA256SUMS');
      assert.equal(bumped.archiveUrl, 'https://github.com/anomalyco/opencode/releases/download/v2.9.0/opencode-darwin-arm64.zip');

      process.env['INPUT_OPENCODE-RELEASE-BASE-URL'] = 'https://mirror.example/opencode/';
      process.env['INPUT_OPENCODE-SUMS-URL'] = 'https://mirror.example/checksums.txt';
      const explicit = mod.installSources({ platform: 'linux', arch: 'arm64' });
      assert.equal(explicit.base, 'https://mirror.example/opencode');
      assert.equal(explicit.sumsUrl, 'https://mirror.example/checksums.txt');
      assert.equal(explicit.archiveUrl, 'https://mirror.example/opencode/opencode-linux-arm64.tar.gz');
    });
  });

  it('rejects malformed version and non-http URLs', () => {
    withInstaller((state) => {
      process.env['INPUT_OPENCODE-VERSION'] = 'latest';
      assert.throws(() => mod.installSources({ platform: 'linux', arch: 'x64' }), /EXIT:1/);
      process.env['INPUT_OPENCODE-VERSION'] = 'v2.6.7';
      process.env['INPUT_OPENCODE-SUMS-URL'] = 'file:///etc/passwd';
      assert.throws(() => mod.installSources({ platform: 'linux', arch: 'x64' }), /EXIT:1/);
      assert.ok(state.errors.some((m) => /http\(s\) URL/.test(m)));
    });
  });
});

describe('parseSha256Sums', () => {
  const asset = 'opencode-linux-x64.tar.gz';
  const digest = 'a'.repeat(64);

  it('parses a well-formed manifest', () => {
    assert.equal(mod.parseSha256Sums(`${digest}  ${asset}\n${'b'.repeat(64)}  other.zip\n`, asset), digest);
    assert.equal(mod.parseSha256Sums(`${digest} *${asset}\r\n`, asset), digest);
  });

  it('returns null for malformed or incomplete manifests', () => {
    assert.equal(mod.parseSha256Sums('', asset), null);
    assert.equal(mod.parseSha256Sums('not a checksum\n', asset), null);
    assert.equal(mod.parseSha256Sums(`${'z'.repeat(64)}  ${asset}\n`, asset), null);
    assert.equal(mod.parseSha256Sums(`${'b'.repeat(64)}  other.zip\n`, asset), null);
    assert.equal(mod.parseSha256Sums(`${digest}  ${asset}\n${digest}  ${asset}\n`, asset), null);
    assert.equal(mod.parseSha256Sums(`${digest}  ${asset}\nmalformed\n`, asset), null);
  });
});

describe('installOpenCode pinned archive verification', () => {
  it('succeeds when the archive matches SHA256SUMS, chmods the binary and updates GITHUB_PATH', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      const sumsText = `${sha256(archive)}  ${asset}\n${'b'.repeat(64)}  opencode-darwin-arm64.zip\n`;
      process.env['INPUT_OPENCODE-RELEASE-BASE-URL'] = 'https://mirror.example/releases/v2.6.7';
      mockDownloads(state, { archive, sumsText });

      const bin = await mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' });
      assert.equal(bin, path.join(state.home, '.opencode', 'bin', 'opencode'));
      assert.equal(fs.readFileSync(bin, 'utf8'), state.binaryContent);
      assert.equal(fs.statSync(bin).mode & 0o777, 0o755);
      assert.equal(fs.readFileSync(state.pathFile, 'utf8'), `${path.dirname(bin)}\n`);
      assert.deepEqual(state.fetchCalls.map((c) => c.url), [
        'https://mirror.example/releases/v2.6.7/SHA256SUMS',
        `https://mirror.example/releases/v2.6.7/${asset}`,
      ]);
      assert.ok(state.fetchCalls.every((c) => c.init && c.init.signal));
      assert.equal(state.execCalls.some((c) => /curl/.test(c.prog) || /curl/.test(JSON.stringify(c.args))), false);
      assert.equal(state.execCalls.some((c) => c.prog === 'bash'), false);
    });
  });

  it('uses unzip and the zip asset on darwin', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('darwin', 'arm64');
      const archive = Buffer.from('fake-zip-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });

      const bin = await mod.installOpenCode({ home: state.home, platform: 'darwin', arch: 'arm64' });
      assert.ok(fs.existsSync(bin));
      assert.ok(state.execCalls.some((c) => c.prog === 'unzip' && String(c.args[2]).endsWith(asset)));
      assert.equal(state.execCalls.some((c) => c.prog === 'tar'), false);
    });
  });

  it('fails closed on checksum mismatch and does not install a binary', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      mockDownloads(state, {
        archive: Buffer.from('tampered-archive'),
        sumsText: `${'c'.repeat(64)}  ${asset}\n`,
      });

      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /checksum mismatch/.test(m) && m.includes(asset)));
      assert.equal(fs.existsSync(path.join(state.home, '.opencode', 'bin', 'opencode')), false);
      assert.equal(fs.readFileSync(state.pathFile, 'utf8'), '');
      assert.equal(state.execCalls.some((c) => c.prog === 'tar' || c.prog === 'unzip'), false);
    });
  });

  it('fails closed when SHA256SUMS is missing or malformed', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      mockDownloads(state, { archive: Buffer.from('archive'), sumsText: `${'b'.repeat(64)}  other.tar.gz\n` });
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /Missing or malformed SHA256SUMS/.test(m)));
      assert.equal(state.fetchCalls.length, 1, 'archive must not be downloaded without a valid manifest entry');
    });

    await withInstaller(async (state) => {
      state.fetchImpl = async () => response('', 404);
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /Could not download OpenCode 2 SHA256SUMS/.test(m)));
    });

    await withInstaller(async (state) => {
      mockDownloads(state, { archive: Buffer.from('archive'), sumsText: 'garbage line\n' });
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /Missing or malformed SHA256SUMS/.test(m)));
    });
  });

  it('reports timeouts for sums download, archive download and extraction', async () => {
    await withInstaller(async (state) => {
      state.fetchImpl = async () => {
        throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /SHA256SUMS download timed out/.test(m)));
    });

    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      state.fetchImpl = async (url) => {
        if (String(url).endsWith('/SHA256SUMS')) return response(`${'a'.repeat(64)}  ${asset}\n`);
        throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /archive download timed out/.test(m)));
    });

    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('archive');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      state.execImpl = (prog, args) => {
        if (prog === 'tar') throw Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' });
        if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
        return '';
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /installer timed out/.test(m)));
    });
  });

  it('keeps install idempotent when a v2 binary is already present', async () => {
    await withInstaller(async (state) => {
      const binDir = path.join(state.home, '.opencode', 'bin');
      const bin = path.join(binDir, 'opencode');
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(bin, '#!/bin/sh\necho opencode 2.3.0\n', { mode: 0o755 });

      const result = await mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' });
      assert.equal(result, bin);
      assert.equal(state.fetchCalls.length, 0);
      assert.equal(fs.readFileSync(state.pathFile, 'utf8'), `${binDir}\n`);
    });
  });

  it('detects gzip compression for tar extraction and uses plain tar otherwise', async () => {
    await withInstaller(async (state) => {
      const dir = path.join(state.root, 'out');
      fs.mkdirSync(dir);
      const gzPath = path.join(state.root, 'archive.tar.gz');
      const tarPath = path.join(state.root, 'plain.tar.gz');
      fs.writeFileSync(gzPath, Buffer.from([0x1f, 0x8b, 0x00]));
      fs.writeFileSync(tarPath, Buffer.from('not gzip'));

      mod.extractArchive(gzPath, 'opencode-linux-x64.tar.gz', dir);
      mod.extractArchive(tarPath, 'opencode-linux-x64.tar.gz', dir);
      const tarCalls = state.execCalls.filter((c) => c.prog === 'tar');
      assert.deepEqual(tarCalls.map((c) => c.args[0]), ['-xzf', '-xf']);
      assert.deepEqual(tarCalls.map((c) => c.opts.timeout), [mod.TIMEOUTS.extract, mod.TIMEOUTS.extract]);
    });
  });

  it('enforces download byte limits and removes partial files', async () => {
    await withInstaller(async (state) => {
      const dest = path.join(state.root, 'partial.bin');
      state.fetchImpl = async () => response(Buffer.from('too large'));
      await assert.rejects(
        mod.downloadFile('https://mirror.example/big', dest, { timeoutMs: 1000, maxBytes: 3 }),
        /exceeds 3 bytes/,
      );
      assert.equal(fs.existsSync(dest), false);
    });
  });

  it('extracts only the single opencode member', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      await mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' });
      const tarCall = state.execCalls.find((c) => c.prog === 'tar');
      assert.ok(tarCall, 'tar should be invoked');
      assert.equal(tarCall.args[tarCall.args.length - 1], 'opencode', 'tar must name only the opencode member');
    });

    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('darwin', 'arm64');
      const archive = Buffer.from('fake-zip-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      await mod.installOpenCode({ home: state.home, platform: 'darwin', arch: 'arm64' });
      const unzipCall = state.execCalls.find((c) => c.prog === 'unzip');
      assert.ok(unzipCall, 'unzip should be invoked');
      assert.ok(unzipCall.args.includes('opencode'), 'unzip must name only the opencode member');
    });
  });

  it('fails closed when the extracted opencode entry is a symlink', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      state.execImpl = (prog, args) => {
        if (prog === 'tar') {
          const dir = args[args.indexOf('-C') + 1];
          fs.symlinkSync('/etc/passwd', path.join(dir, 'opencode'));
          return '';
        }
        if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
        return '';
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /did not contain an 'opencode' binary/.test(m)));
    });
  });

  it('fails closed when an archive member uses a ../opencode traversal name', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      const outside = path.join(state.root, 'escaped-opencode');
      state.execImpl = (prog, args) => {
        if (prog === 'tar') {
          const dir = args[args.indexOf('-C') + 1];
          // Simulate an extractor honoring a traversal member name: it writes
          // outside extractDir instead of (or in addition to) opencode there.
          fs.writeFileSync(outside, state.binaryContent, { mode: 0o755 });
          return '';
        }
        if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
        return '';
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /did not contain an 'opencode' binary/.test(m)));
      assert.equal(fs.existsSync(path.join(state.home, '.opencode', 'bin', 'opencode')), false);
    });
  });

  it('fails closed when an archive member uses an opencode/../evil traversal name', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      state.execImpl = (prog, args) => {
        if (prog === 'tar') {
          const dir = args[args.indexOf('-C') + 1];
          // Simulate extraction resolving a traversal member into a sibling
          // of extractDir rather than a real opencode binary inside it.
          fs.writeFileSync(path.join(dir, '..', 'evil'), state.binaryContent, { mode: 0o755 });
          return '';
        }
        if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
        return '';
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /did not contain an 'opencode' binary/.test(m)));
      assert.equal(fs.existsSync(path.join(state.home, '.opencode', 'bin', 'opencode')), false);
    });
  });

  it('fails closed when the extractDir parent is symlinked for traversal', async () => {
    await withInstaller(async (state) => {
      const asset = mod.releaseAssetName('linux', 'x64');
      const archive = Buffer.from('fake-archive-bytes');
      mockDownloads(state, { archive, sumsText: `${sha256(archive)}  ${asset}\n` });
      state.execImpl = (prog, args) => {
        if (prog === 'tar') {
          const dir = args[args.indexOf('-C') + 1];
          // Symlinked parent component: extraction must not follow it out
          // of extractDir.
          fs.symlinkSync(state.root, path.join(dir, 'opencode'));
          fs.writeFileSync(path.join(dir, 'opencode', 'evil'), state.binaryContent, { mode: 0o755 });
          return '';
        }
        if (Array.isArray(args) && args[0] === '--version') return 'opencode 2.6.7\n';
        return '';
      };
      await expectFail(mod.installOpenCode({ home: state.home, platform: 'linux', arch: 'x64' }));
      assert.ok(state.errors.some((m) => /did not contain an 'opencode' binary/.test(m)));
      assert.equal(fs.existsSync(path.join(state.home, '.opencode', 'bin', 'opencode')), false);
    });
  });

  it('passes the member name to extractArchive for both formats', () => {
    withInstaller((state) => {
      const dir = path.join(state.root, 'out');
      fs.mkdirSync(dir);
      const gzPath = path.join(state.root, 'archive.tar.gz');
      const zipPath = path.join(state.root, 'archive.zip');
      fs.writeFileSync(gzPath, Buffer.from([0x1f, 0x8b, 0x00]));
      fs.writeFileSync(zipPath, Buffer.from('pk'));

      mod.extractArchive(gzPath, 'opencode-linux-x64.tar.gz', dir);
      mod.extractArchive(zipPath, 'opencode-darwin-arm64.zip', dir);

      const tarCall = state.execCalls.find((c) => c.prog === 'tar');
      const unzipCall = state.execCalls.find((c) => c.prog === 'unzip');
      assert.equal(tarCall.args[tarCall.args.length - 1], 'opencode');
      assert.ok(unzipCall.args.includes('opencode'));
    });
  });

  it('source contains no curl-to-bash installation pipeline', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
    assert.equal(/curl[^\n]*\|\s*bash/.test(src), false);
    assert.equal(/opencode\.ai\/v2\/install/.test(src), false);
  });
});
