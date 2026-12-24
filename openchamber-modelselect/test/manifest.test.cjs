'use strict';

/**
 * Contract test for the extension manifest.
 *
 * The manifest needs no `files` capability and no `filesystem` paths any more:
 * the local service owns every read and write, the Work Status section is
 * host-rendered, and the session action runs in the background entry. It asks
 * for the session control grants instead (`sessionControl.answers`), which is
 * what lets the service answer the agent's requests for the user. Parsing
 * with the SDK's own `parseManifestJson` keeps this honest across SDK bumps.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PACKAGE = path.join(__dirname, '..', 'package.json');
const ROOT = path.join(__dirname, '..');

describe('extension manifest', () => {
  it('parses as an OpenChamber guest', async () => {
    const { parseManifestJson } = await import('@openchamber/sdk/schemas');
    const pkg = JSON.parse(fs.readFileSync(PACKAGE, 'utf8'));
    const result = parseManifestJson(JSON.stringify(pkg.openchamber));
    assert.ok(result.ok, JSON.stringify(result));

    const openchamber = pkg.openchamber;
    // Identity beside `contributes` (the form that needs no panel).
    assert.equal(openchamber.id, 'model-select');
    assert.equal(openchamber.name, 'Model select');
    assert.equal(openchamber.icon, 'window');
    assert.equal(openchamber.contributes.panel.id, undefined, 'panel carries the entry only');

    const contributes = result.manifest.contributes;
    assert.equal(contributes.panel.entry, 'panel/index.html');
    assert.equal(contributes.panel.mobile, true, 'the panel opts into the phone');
    assert.equal(contributes.background.entry, 'background/index.html');
    assert.equal(contributes.statusSection.source.path, '/status');
    assert.equal(contributes.statusSection.source.interval, 2000);
    assert.equal(contributes.statusSection.entry, undefined, 'the iframe entry is gone');
    assert.equal(contributes.statusSection.title, undefined, 'the section uses the extension name');
    assert.equal(contributes.statusSection.requiresProject, true);
    assert.equal(contributes.service.entry, 'service/main.js');
    assert.equal(contributes.service.runtime, 'host');
    assert.equal(contributes.service.keepRunning, undefined, 'host wakes replace the refresh timer');
    assert.deepEqual(contributes.service.schedule, [
      { id: 'routing-refresh', cron: '*/1 * * * *' },
      { id: 'quota-probe', cron: '*/5 * * * *' },
    ], 'host wakes replace the refresh timer');
    assert.deepEqual(contributes.service.provides, ['quota'], 'quota provider role');
    assert.deepEqual(contributes.quota, { providers: ['opencode', 'opencode-go'] },
      'the real OpenCode keys feed the live Go refresh');
    assert.equal(contributes.capabilities, undefined, 'no file grants: the service owns I/O');
    assert.equal(contributes.filesystem, undefined, 'no filesystem paths any more');
    assert.deepEqual(contributes.sessionControl, { answers: true }, 'the service answers requests for the user');
    assert.deepEqual(contributes.sessionEvents, {
      events: ['turn-started', 'turn-finished', 'turn-failed', 'permission-asked', 'question-asked',
        'session-archived', 'session-deleted'],
      content: true,
    }, 'the service learns turn state, what the agent asks, and session cleanup');
    assert.equal(contributes.actions.length, 1);
    assert.deepEqual(contributes.actions[0], {
      id: 'model-pick',
      label: 'Model select pick',
      where: 'session',
      mode: 'background'
    });
    // The phone opt-in and ready.device need the 2.8.1 surface; actions that
    // wait for app readiness need 2.8.2.
    assert.equal(pkg.openchamber.engines.openchamber, '>=2.8.2');
  });

  it('asks for the session answers line in the approval dialog', async () => {
    const { requestedGuestCapabilities } = await import('@openchamber/sdk');
    const pkg = JSON.parse(fs.readFileSync(PACKAGE, 'utf8'));
    const requested = requestedGuestCapabilities(pkg.openchamber.contributes);
    assert.ok(requested.includes('sessionAnswers'), 'the approval lists the answers grant');
    assert.ok(requested.includes('sessionControl'), 'the approval lists the session control grant');
    assert.ok(requested.includes('transcript'), 'the form fields come with the transcript grant');
    assert.ok(!requested.includes('files'), 'no file grant: the service owns I/O');
  });

  it('ships every entry it names', () => {
    for (const file of [
      'panel/index.html',
      'panel/main.js',
      'service/main.js',
      'background/index.html',
      'background/main.js'
    ]) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), file + ' is missing — run `bun run build`');
    }
  });

  it('never asks for a file capability in the source', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE, 'utf8'));
    const contributes = pkg.openchamber.contributes;
    assert.equal(contributes.capabilities, undefined);
    assert.equal(contributes.filesystem, undefined);
  });

  it('starts no always-on refresh timer', () => {
    for (const rel of ['service/src/main.js', 'service/main.js']) {
      const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(!/setInterval\s*\(/.test(source), rel + ' still starts a refresh interval');
    }
  });

  it('documents the declared schedule entries', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(PACKAGE, 'utf8'));
    for (const entry of pkg.openchamber.contributes.service.schedule) {
      assert.ok(readme.includes(entry.id), 'README is missing schedule id ' + entry.id);
    }
    assert.ok(readme.includes('POST /schedule'), 'README names the wake route');
    assert.ok(readme.includes('"automations": false'), 'README documents the host-automations opt-out');
    assert.ok(/scheduled routing refresh stops entirely/.test(readme), 'README states the opt-out consequence');
    assert.ok(!readme.includes('keepRunning'), 'README still promises an always-on service');
  });
});
