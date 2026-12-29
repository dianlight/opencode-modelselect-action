'use strict';

/**
 * Service quota provider: POST /quota reports the Go windows plus one entry
 * per provider variant of every model in the chains, grouped by model, with
 * the real local state (Go only where it applies, latch, inventory).
 *
 * GET /status runs first because the quota call carries no directory: it is
 * how the service remembers the project. No credentials are sent, so the live
 * Go refresh stays out of the run and the cached snapshot answers.
 *
 * The fixture times are computed by a `fixture` GETTER at run time, not at
 * module load: the service treats a runtime-inventory snapshot as fresh for
 * only 60s (`inventoryKeys`), and a full sim run reaches this scenario well
 * after that — a load-time `fetchedAt` then reads as stale and the inventory
 * answer changes shape.
 */

module.exports = {
  id: 'service/quota-chain-models',
  component: 'service',
  title: 'POST /quota reports every chain model grouped by model, not only Go',
  get fixture() {
    const NOW = Date.now();
    return {
      pluginConfig: '{\n' +
        '  "plugins": [\n' +
        '    {\n' +
        '      "package": "@dianlight/opencode-modelselect-plugin",\n' +
        '      "options": { "tier": "auto", "autoPreference": "free-first" }\n' +
        '    }\n' +
        '  ]\n' +
        '}\n',
      configV2: {
        config: {
          'task-types-v2': {
            generic: { model: 'alpha', models: ['alpha', 'beta'] },
          },
        },
      },
      registry: {
        registry: {
          schema_version: 2,
          models: {
            alpha: {
              id: 'alpha',
              variants: [
                { provider: 'opencode', model: 'alpha-free', free: true, cost: 0 },
                { provider: 'opencode-go', model: 'alpha', free: false, cost: 1 },
              ],
            },
            beta: {
              id: 'beta',
              variants: [{ provider: 'openrouter', model: 'beta', free: false, cost: 2 }],
            },
          },
        },
      },
      status: { taskType: 'generic', model: 'opencode-go/alpha' },
      usage: {
        fetchedAt: NOW,
        source: 'limits',
        go: { monthly: { percent: 30, limited: false, resetsAt: NOW + 3600 * 1000 } },
      },
      latch: {
        version: 2,
        models: {
          'opencode/alpha-free': {
            at: NOW - 1000,
            until: NOW + 60 * 60 * 1000,
            kind: 'exhaustion',
            detail: 'spent',
          },
        },
      },
      runtimeInventory: {
        fetchedAt: NOW,
        models: [
          { id: 'alpha-free', providerID: 'opencode', enabled: true },
          { id: 'alpha', providerID: 'opencode-go', enabled: true },
        ],
      },
    };
  },
  steps: [
    { method: 'GET', path: '/status', query: { directory: '{{project}}' } },
    {
      method: 'POST',
      path: '/quota',
      body: {
        v: 1,
        requestId: 'req_quota_chain',
        method: 'usage.read',
        provider: 'ext-model-select',
        input: { credentials: {} },
      },
    },
  ],
  expect: {
    http: [
      { status: 200 },
      {
        status: 200,
        jsonContains: {
          ok: true,
          data: {
            ok: true,
            configured: true,
            usage: {
              windows: { 'Go monthly': { usedPercent: 30 } },
              models: {
                // The latched model: its retry countdown is clock-dependent,
                // so only the entry itself is asserted.
                alpha: { windows: {} },
                beta: {
                  windows: { 'beta[ORT] unavailable': { usedPercent: null } },
                },
              },
            },
          },
        },
      },
    ],
  },
};
