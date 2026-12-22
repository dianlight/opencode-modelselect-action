'use strict';

/**
 * Console partner custom route (`/inference/custom/<conn_id>`): endpoint
 * resolution, routability and the auth route signal. The provider-scoped
 * endpoints key must win over the historical bare-id key, because a partner
 * model can share its bare id with a Zen/Go model.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  endpointFor,
  protocolFor,
  endpointPathFor,
  endpointRoutable,
} = require('../src/shared/select');
const { isCustomEndpointPath } = require('../src/v2');

describe('custom partner endpoints', () => {
  const config = {
    endpoints: {
      'gpt-5.6-luna': 'responses',
      'openrouter/gpt-5.6-luna': 'custom',
    },
    endpoint_paths: {
      'openrouter/gpt-5.6-luna': '/inference/custom/conn_abc',
      'opencode/gpt-5.6-luna': '/inference/openai/v1',
    },
  };

  it('prefers the provider-scoped endpoints key over the bare id', () => {
    assert.equal(endpointFor(config, 'openrouter/gpt-5.6-luna'), 'custom');
    assert.equal(endpointFor(config, 'opencode/gpt-5.6-luna'), 'responses');
  });

  it('keeps the bare-id fallback for legacy configs', () => {
    assert.equal(endpointFor({ endpoints: { 'gpt-5.6-luna': 'responses' } }, 'gpt-5.6-luna'), 'responses');
  });

  it('resolves the endpoint path by full ref', () => {
    assert.equal(
      endpointPathFor(config, 'openrouter/gpt-5.6-luna'),
      '/inference/custom/conn_abc',
    );
  });

  it('treats the custom route as routable', () => {
    assert.equal(endpointRoutable(config, 'openrouter/gpt-5.6-luna'), true);
  });

  it('classifies custom endpoint paths', () => {
    assert.equal(isCustomEndpointPath('/inference/custom/conn_abc'), true);
    assert.equal(isCustomEndpointPath('/inference/openai/v1'), false);
    assert.equal(isCustomEndpointPath(null), false);
  });
});

describe('protocol resolution (route label vs wire protocol)', () => {
  const config = {
    endpoints: {
      'openrouter/gpt-5.6-luna': 'custom',
      'openrouter/antdigital/lingdt-decision-fast-1.0:free': 'custom',
      'opencode/gpt-5.6-luna': 'responses',
    },
    protocol: {
      'openrouter/gpt-5.6-luna': 'chat',
      'openrouter/antdigital/lingdt-decision-fast-1.0:free': 'decisions',
      'lingdt-decision-fast-1-0': 'decisions',
    },
  };

  it('resolves a protocol by provider-scoped ref', () => {
    assert.equal(protocolFor(config, 'openrouter/gpt-5.6-luna'), 'chat');
  });

  it('resolves a protocol by canonical basename', () => {
    assert.equal(protocolFor(config, 'lingdt-decision-fast-1-0'), 'decisions');
    assert.equal(protocolFor(config, 'openrouter/antdigital/lingdt-decision-fast-1.0:free'), 'decisions');
  });

  it('returns null for an unknown model, never a guessed chat', () => {
    assert.equal(protocolFor(config, 'nobody/unknown-model'), null);
    assert.equal(protocolFor(null, 'nobody/unknown-model'), null);
  });

  it('keeps a custom endpoint routable only for chat-side protocols', () => {
    assert.equal(endpointRoutable(config, 'openrouter/gpt-5.6-luna'), true);
    assert.equal(endpointRoutable(config, 'openrouter/antdigital/lingdt-decision-fast-1.0:free'), false);
  });
});
