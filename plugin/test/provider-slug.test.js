'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { canonicalProviderID, canonicalRef, CONSOLE_PREFIX } = require('../src/shared/provider-slug');

test('console-prefixed runtime ids canonicalize to the catalog slug', () => {
  assert.equal(canonicalProviderID('console-openrouter'), 'openrouter');
  assert.equal(canonicalProviderID('console-vercel-ai-gateway'), 'vercel-ai-gateway');
  assert.equal(CONSOLE_PREFIX, 'console-');
});

test('bare ids pass through lowercased, blanks collapse to empty', () => {
  assert.equal(canonicalProviderID('opencode'), 'opencode');
  assert.equal(canonicalProviderID('  OpenRouter  '), 'openrouter');
  assert.equal(canonicalProviderID(''), '');
  assert.equal(canonicalProviderID(null), '');
  assert.equal(canonicalProviderID(undefined), '');
});

test('canonicalRef canonicalizes the provider half and preserves the model', () => {
  assert.equal(canonicalRef('console-openrouter/openrouter/free'), 'openrouter/openrouter/free');
  assert.equal(canonicalRef('openrouter/nvidia/nemotron-3.5-lightning:free'), 'openrouter/nvidia/nemotron-3.5-lightning:free');
  // Model ids keep their case; only the provider half normalizes.
  assert.equal(canonicalRef('Console-Google/Gemma-4-26B'), 'google/Gemma-4-26B');
  // No slash / malformed input passes through (mirrors core normalizeRef).
  assert.equal(canonicalRef('plain'), 'plain');
  assert.equal(canonicalRef(''), '');
  assert.equal(canonicalRef('/leading'), '/leading');
});

test('canonicalRef accepts row-like objects like the core refKey', () => {
  assert.equal(canonicalRef({ providerID: 'console-openrouter', id: 'nvidia/x:free' }), 'openrouter/nvidia/x:free');
  assert.equal(canonicalRef({ provider: 'console-google', model: 'gemma-4' }), 'google/gemma-4');
  assert.equal(canonicalRef({ providerID: 'console-openrouter' }), '');
});
