'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('os');
const path = require('node:path');

const v2 = require('../src/v2.js');
const { seedCache, isolateAuth } = require('./helpers');

const CACHE = (dir) => path.join(dir, '.opencode', '.modelselect-cache');
const VIRTUAL = { providerID: 'modelselect', id: 'auto-free-first' };

describe('catalog-miss inline http.request', () => {
  it('detects inventory miss, reports, and does not latch quota', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-catalog-inline-'));
    const restore = isolateAuth(dir);
    try {
      // No catalog: legacy resolve picks opencode/a regardless of inventory.
      seedCache(dir, { 'task-types': { review: { go: 'opencode-go/b', free: 'opencode/a' } } });
      fs.mkdirSync(CACHE(dir), { recursive: true });
      // Runtime inventory knows only b, so a is a catalog miss.
      fs.writeFileSync(
        path.join(CACHE(dir), 'runtime-inventory.json'),
        JSON.stringify({ fetchedAt: Date.now(), models: [{ providerID: 'opencode-go', id: 'b', enabled: true }] }),
      );

      const seen = { switches: [], synthetics: [], hooks: {} };
      const providers = new Map();
      for (const id of ['opencode', 'opencode-go']) {
        providers.set(id, {
          provider: { id, name: id, activation: 'enabled', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `https://example.test/${id}/v1` } },
          models: new Map([['x', { id: 'x', modelID: 'x', providerID: id }]]),
        });
      }
      const cleanup = await v2.setup({
        options: { tier: 'free', taskType: 'review', verbose: true },
        location: { directory: dir },
        session: {
          async hook(name, cb) { seen.hooks[name] = cb; },
          async switchModel(input) { seen.switches.push(input); },
          async synthetic(input) { seen.synthetics.push(input.text || ''); },
          async prompt(input) { seen.synthetics.push(input.text || ''); },
        },
        provider: {
          async transform(cb) {
            cb({
              get: (id) => providers.get(id),
              add: ({ info, models }) => providers.set(info.id, { provider: info, models: new Map(models.map((m) => [m.id, m])) }),
              remove: (id) => providers.delete(id),
              models: { set: (pid, models) => { const r = providers.get(pid); if (r) r.models = new Map(models.map((m) => [m.id, m])); } },
            });
          },
        },
      });

      try {
        await seen.hooks.context({ sessionID: 's1', agent: 'review', model: VIRTUAL, messages: [] });
        const headerMap = {};
        const req = { headers: { set: (k, v) => { headerMap[k] = v; }, delete: (k) => { delete headerMap[k]; }, get: (k) => headerMap[k] }, clone: () => ({ text: async () => '' }) };
        await seen.hooks['http.request']({ sessionID: 's1', model: VIRTUAL, request: req });

        // No quota latch written for catalog miss
        const latchPath = path.join(CACHE(dir), 'free-quota.json');
        if (fs.existsSync(latchPath)) {
          const latch = JSON.parse(fs.readFileSync(latchPath, 'utf8'));
          const keys = latch.models ? Object.keys(latch.models) : (latch.model ? [latch.model] : []);
          assert.ok(!keys.some((k) => String(k).includes('opencode/a')), 'should not latch quota for catalog miss');
        }
        // Catalog miss recorded
        const missPath = path.join(CACHE(dir), 'catalog-miss.json');
        assert.ok(fs.existsSync(missPath), 'catalog-miss.json written');
        const miss = fs.readFileSync(missPath, 'utf8');
        assert.match(miss, /opencode\/a/);
        // Report emitted
        const report = seen.synthetics.join('\n');
        assert.match(report, /catalog-miss|no candidate left|chain failover/);
      } finally {
        await cleanup?.();
      }
    } finally {
      restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
